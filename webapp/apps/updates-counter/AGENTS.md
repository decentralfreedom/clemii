# clemii update counter guidance

A Cloudflare Worker in front of the update origin (`updates.clemii.com` and the
legacy `updates.behu.sh`, both the R2 bucket `hush`). It passes the appcast,
update ZIPs, deltas and DMGs through unchanged and counts them as daily totals
(PRD: `docs/explanation/privacy-first-usage-counts.md`, R1 and R3). Its journey
and invariants are in `docs/user-journeys/update-counting.md`; read it first.

- **Fail open.** Every request reaches the origin unchanged and the origin's own
  `Response` is returned. Counting runs in `waitUntil`, after the response is in
  hand, with a timeout; its errors are swallowed. Never read, clone or rewrite a
  body or a response header, and keep `ctx.passThroughOnException()`.
- **No personal data.** The IP address and User-Agent are hashed with the day's
  salt in memory only. Never write the salt, a hash, an address or a User-Agent
  to storage (Durable Object storage keeps a 30-day recovery history), never log
  request data (`console.*` takes fixed messages only), and never turn on Workers
  Logs, traces or Logpush in `cloudflare.config.ts`.
- **Days are US Pacific days** (`src/days.ts`), from `PACIFIC_DAYS_SINCE`
  (2026-12-20) on; earlier days are UTC days. Never move that date once it has
  passed, and never give one date two kinds of day.
- **Stored is only** day, kind (`appcast_check`, `zip`, `delta`, `dmg`), version, count.
  A new field, kind or free-text value needs the owner's approval and the
  privacy policy (section 7, `apps/web/src/legal/LegalPages.tsx`) first.
- **Least privilege.** The Worker binds no R2 bucket, KV, database or service;
  it uses only its own two Durable Object classes, two text settings and the
  read token, and reaches R2 only through the public origin.
- Use the `cf` CLI with `cloudflare.config.ts`; do not add Wrangler or a
  Wrangler configuration. Dependencies are pinned to exact versions.
- `cf deploy` (default mode) never attaches routes. Routes are attached only with
  `cf deploy --mode live`, by the owner, after the privacy policy is live; see
  `macos/docs/operations/app-updates.md` for attach, fail-open and rollback.

## Required verification

Run from this directory:

- `bun run lint`
- `bun test` (unit tests: parsing, kinds, deduplication, fail-open, read endpoint)
- `bun run test:integration` (needs Node.js 22.19 or later: builds the bundle with
  `cf build` and runs it in workerd in front of a fake R2 origin)
