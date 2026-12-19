<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (c) 2026 Clemens Kressmann -->

# Update counting

## Outcome

The owner learns how many installations check for updates each day, which
versions they report, and how many update ZIPs and DMGs are delivered, as daily
totals. Nobody who checks for updates or downloads clemii notices anything: the
same bytes, headers, status and speed as without counting.

## Starting state and trigger

- clemii (and builds released as hush) checks
  `https://updates.clemii.com/alpha/appcast.xml` (or `updates.behu.sh`) about once
  a day while it runs, with `User-Agent: clemii/<version> Sparkle/<version>`
  (from alpha 17: `clemii/<version>-<slug> (<build>) Sparkle/<version>`).
- Sparkle downloads a delta (`alpha/clemii23-22.delta`) or the full
  `alpha/clemii-<version>-build.<build>.zip` for an update; a visitor downloads
  `downloads/*.dmg` from clemii.com.
- Both hostnames are custom domains of the R2 bucket `hush`. The Worker runs only
  on these routes (attached by the owner with `cf deploy --mode live`):
  `updates.clemii.com/alpha/appcast.xml`, `updates.clemii.com/alpha/clemii*`,
  `updates.clemii.com/downloads/*`, `updates.behu.sh/alpha/appcast.xml`,
  `updates.behu.sh/alpha/clemii*`, `updates.behu.sh/downloads/*`. Release notes
  (`clemii-….md`) pass through uncounted; every other file never reaches the
  Worker.

## Observable result

- The client gets the origin's own response: `fetch(request)` to the origin, the
  same `Response` returned, nothing read, cloned or rewritten.
- After the response, in `waitUntil`, the Worker counts a request when it is a GET
  answered with 200, 206 or 304, and for a range request only the range starting
  at byte 0:
  - `appcast_check` with the version from the User-Agent: the release
    (`0.1.0-alpha.16` from `clemii/0.1.0-alpha.16 (24) Sparkle/2.9.0`; the build
    is validated, not stored), `0.1.0` from today's form, `hush-0.1.0`, or `other`
    when it does not match the fixed Sparkle pattern;
  - `zip` and `dmg` with the release from the file name
    (`0.1.0-alpha.14-build.23`), `latest` for `hush-latest.dmg`, or `other`
    (since 2026-12-19 `hush-latest.dmg` is a Redirect Rule that runs before the
    Worker, so `latest` stays at 0 and the redirected download counts as its
    release);
  - `delta` with the build pair from the file name (`23-22` for
    `clemii23-22.delta`: build 23, updating from 22), or `other`.
- A day is the US Pacific calendar day (America/Los_Angeles, the time zone of
  every clemii report): midnight to midnight in Los Angeles, 23 hours when
  daylight saving time starts and 25 when it ends. Days before 2026-12-20
  (`PACIFIC_DAYS_SINCE` in `src/days.ts`) were counted as UTC days and stay so.
  The switch day 2026-12-19 runs from UTC midnight to the first Pacific midnight
  (2026-12-20 08:00 UTC), 32 hours, so every request belongs to exactly one day
  and no date is both a UTC and a Pacific day.
- `GET /v1/totals?from=YYYY-MM-DD&to=YYYY-MM-DD` on the Worker's workers.dev
  address, with `Authorization: Bearer <READ_TOKEN>`, returns daily totals; the
  current day is marked as `partial_day`. The answer names the day basis:
  `time_zone` (`America/Los_Angeles`) and `pacific_days_since` (`2026-12-20`).
  A day on or after `pacific_days_since` is a US Pacific day; an earlier day is
  a UTC day, and the day before it is the 32-hour switch day:

  ```json
  { "from": "2026-12-18", "to": "2026-12-21", "partial_day": "2026-12-21",
    "time_zone": "America/Los_Angeles", "pacific_days_since": "2026-12-20",
    "totals": [{ "day": "2026-12-18", "kind": "appcast_check", "version": "0.1.0", "count": 12 }] }
  ```

## Recovery

- Counting fails (store unreachable, over a limit, slow, throws): the response is
  unaffected; counting gives up after 5 seconds and logs a fixed message with the
  error name only.
- The Worker itself throws: `passThroughOnException()` sends the request to the
  origin as if there were no Worker.
- The Workers Free plan's 100,000 requests a day are used up: each route must be
  set to fail open in the dashboard, so the Worker is bypassed and updates keep
  working; counting pauses until Cloudflare resets the limit at midnight UTC.
- Rollback: detach the routes (see `macos/docs/operations/app-updates.md`).

## Invariants

- No IP address, User-Agent, salt or hash is ever written to storage or logs.
  Deduplication uses SHA-256 over a random salt per day, the kind, the version,
  the address and the User-Agent, held only in the day's Durable Object's memory,
  and forgotten at day end (two minutes after Pacific midnight) or when the
  object leaves memory.
- A day ends at its own end, never earlier: a day's alarm that fires before it
  (one set while days were UTC days) moves on to the day's end.
- Stored are only day, kind, version and count (`meta` holds the day and a closed
  flag; `daily_totals` the archive).
- Workers Logs, traces and Logpush are off. The read endpoint compares the token in
  constant time and answers `no-store`.
- The privacy policy (section 7) describes exactly this and is published before
  the routes are attached.

## Evidence

| Scenario | Automated evidence |
| --- | --- |
| COUNT-001 User-Agent parsing and kinds | `tests/classify.test.ts`: "User-Agent parsing", "kinds", "deliveries" |
| COUNT-002 Deduplication within a day and across a day change | `tests/ledger.test.ts`: "deduplication within one day", "day change" |
| COUNT-003 Nothing personal stored | `tests/ledger.test.ts`: "what is stored"; `tests/integration/passthrough.ts`: "no address, User-Agent, salt or hash reaches Durable Object storage on disk" |
| COUNT-004 Fail-open | `tests/handler.test.ts`: "fail-open" (store unreachable, throws, over its limit, never answers) |
| COUNT-005 Byte-for-byte passthrough | `tests/integration/passthrough.ts`: "byte-for-byte passthrough" (appcast, 304, ZIP ranges, 416, DMG, HEAD, 404) |
| COUNT-006 Read endpoint auth | `tests/read-api.test.ts`; `tests/integration/passthrough.ts`: "the read endpoint refuses a wrong token" |
| COUNT-007 Day end and archive | `tests/integration/passthrough.ts`: "at day end counting stops and the totals move to the archive" |
| COUNT-008 No request data in logs | `tests/handler.test.ts` (fail-open logs); `tests/integration/passthrough.ts`: "the Worker logs no address or User-Agent" |
| COUNT-009 US Pacific days, daylight saving time and the switch from UTC | `tests/days.test.ts`; `tests/handler.test.ts`: "counts the US Pacific day"; `tests/read-api.test.ts`: "marks today as the US Pacific day"; `tests/integration/passthrough.ts`: "the read endpoint names its day basis", "an alarm that fires before the day ends", "workerd finds the same Pacific midnights" |

Not covered automatically: Cloudflare's edge caching under the route, the route's
fail-open setting at the daily limit, and latency on the real route. They are
checked by hand after the routes are attached (`app-updates.md`).

## Known limits

- This departs from the PRD (`docs/explanation/privacy-first-usage-counts.md`,
  section 3.1), which stores totals "per UTC day": by the owner's decision of
  2026-12-19, clemii reports in one time zone, US Pacific, so counter days and
  website days match. Days before 2026-12-20 stay UTC days, and the switch day
  2026-12-19 is 32 hours long; its salt lives for those 32 hours.

- Deduplication works only while the day's Durable Object stays in memory. It
  leaves memory after 70 to 140 seconds without requests
  ([Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/))
  and starts again with a new salt, so repeats that arrive minutes apart count
  again. At today's traffic the totals are close to raw request counts: read
  them as an upper bound. Better deduplication would need the salt in a store,
  which brings back the 30-day recovery history; that is an owner decision.
- Every release before alpha 17 reports `0.1.0` in its User-Agent (`CFBundleShortVersionString`
  is `MARKETING_VERSION`), so its update checks share one version. From alpha 17
  the app sends its release and build, and update checks become per release.
- Installs with automatic checks turned off are not seen; several Macs behind one
  address count as one; a reinstall looks like a new install.
