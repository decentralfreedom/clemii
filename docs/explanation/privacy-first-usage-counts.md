# Privacy-first usage counts

**Status:** proposed, 2026-12-16. Needs the owner's approval before implementation.
**Components:** macOS app, website server (`webapp/apps/web/server`), CMS analytics, privacy policy.

## 1. Why

The CMS counts 203 downloads from 2026-11-21 to 2026-12-15, 96 of them on the
Product Hunt launch day. That number is download *clicks* on clemii.com:

- repeated clicks by one person count again (up to 5 a minute);
- a link checker that follows `/download` counts unless Umami knows it as a bot;
- the click only records the clemii page it started on, so 342 of 393 visits
  since 2026-12-11 show no source, and only links with UTM tags carry a source
  through to the download.

Nothing counts how many people actually use clemii. The owner wants three
honest numbers, privacy first: **how many people use clemii, how they
download it, and from where.**

## 2. Principles

- **No identifiers.** No user ID, install ID, device ID, cookie, fingerprint or
  stored IP address, in the app or on the server.
- **Counts, not people.** The server stores only daily totals per dimension.
  No row describes one person.
- **Nothing about content.** Never anything about what someone dictates,
  which apps they use or what Live Write writes.
- **Honest and visible.** The privacy policy states exactly what is sent. The
  app asks before sending anything and has a clearly labelled setting to change it, and it is open source,
  so anyone can check.
- **Standard methods** that privacy-focused analytics already use (Plausible,
  Umami, TelemetryDeck), and no invented ones.

## 3. What is counted

### 3.1 Active users: a once-a-day signal without an identifier

The app sends at most **one request per day** to `clemii.com`. It decides that
itself: it keeps only the date of its last signal locally. The server counts
requests per day, so the count is the number of Macs that used clemii that day.
That is precise and needs no ID.

Weekly and monthly actives without IDs: the request carries two booleans the app
computes locally, `firstThisWeek` and `firstThisMonth`. The sum of each gives
weekly and monthly actives exactly. Mozilla and Apple use this
"client-side deduplication" pattern for ID-free active counts.

The request body, and nothing else:

| Field | Example | Why |
|---|---|---|
| `day` | `2026-12-16` | which day it counts for (UTC) |
| `firstThisWeek`, `firstThisMonth` | `true`, `false` | weekly and monthly actives |
| `version` | `0.1.0-alpha.14` | which builds are in use, when an old one can be dropped |
| `macOS` | `27` | major version only, for support decisions |
| `engine` | `parakeet-ultra` | which speech model is used, as a category from a fixed list |

No language, no hardware model, no time of day, no usage amounts.

The server endpoint:
- validates every field against fixed lists, so free text can never arrive;
- adds 1 to the matching daily counters;
- discards the request, including its IP address, which is never logged or
  stored.

A rate limit per network rejects abuse without storing addresses.

Sent only when the app is actually used that day (a dictation or the assistant),
not merely because it is running.

### 3.2 Real downloads

- **Files delivered:** Cloudflare's aggregate request counts for the DMG files
  on `updates.clemii.com` (R2), read daily through the Cloudflare analytics API.
  We store totals per day and version only.
- **Unique downloads:** `/download` keeps counting clicks. Unique downloads are
  counted the way Plausible and Umami count unique visitors: a hash of IP
  address and User-Agent with a salt that changes every day and is never
  stored. The same visitor on the same day counts once; after the day ends
  nobody can be recognised again.

### 3.3 Where downloads come from

The first page someone lands on knows where they came from (the `Referer` of
that page view). The page passes only the **source domain** to its download
buttons, for example `/download?from=/&via=producthunt.com`. There is no cookie
and no storage: the value lives only in that page's links. UTM-tagged links keep
working and take precedence.
- Only the registrable domain is kept, never a full URL. Search engines and
  social sites map to a fixed list of names; anything else is reduced to its
  domain, and anything that is not a domain is dropped.
- When there is no referrer, the source is "direct".

### 3.4 Version adoption and update speed

No new data is needed: the daily signal already carries the version, and every
release has a publish time (`macos/release-notes`, the Sparkle appcast).

- **Version share:** the share of daily actives on each version per day.
- **Update speed per release:** the share of daily actives on the new version
  1, 3, 7 and 14 days after it shipped, and the days until 50% and 90% are on
  it.
- **Stragglers:** actives still on a version more than two releases old, by
  macOS version. This shows when users are stuck because a build does not
  support their system, or when automatic updates do not reach them.

These are shares of anonymous daily totals, so no user is ever followed from one
version to the next.

### 3.5 A repeatable privacy-first measurement process

Like the hush-seo skill's routine for articles, each release gets the same
check:

1. When a release ships, record its publish time and the starting version shares.
2. At day 1, 3, 7 and 14, report the update speed (3.4), downloads by source (3.3),
   and actives against the previous release's curve, using only the stored totals.
3. Flag deviations: slower adoption than the last three releases, a rise in
   stragglers on one macOS version, or downloads without a matching rise in actives
   (a failed install or a broken first launch).
4. Every new metric goes through a privacy check before it is added: does it
   need an identifier, a new field or a free-text value? If so, it is not added
   until the owner approves it and the privacy policy says so.

## 4. What the owner sees

The CMS analytics show daily, weekly and monthly active users; the versions
and macOS versions in use; real downloads next to download clicks; and downloads
per source. Every chart states what it counts and its known limits. For
example: a Mac that is offline sends nothing that day.

## 5. Legal and policy

- **Privacy policy (EN and DE):** a section "Usage counts in the app" listing
  the exact fields of 3.1, that no identifier exists, that IP addresses are not
  stored, how to switch it off, and the same for 3.2 and 3.3.
- **Default: ask first (opt-in).** German law has no exemption for usage counting.
  § 25 TDDDG (Art. 5(3) ePrivacy) covers any access to information on the device,
  personal or not; the EDPB reads an app calling an API endpoint, values computed
  on the device and the IP address itself as such an access (Guidelines 2/2023 v2.0,
  paras 33, 53, 55), and the DSK declines to treat reach measurement as exempt
  (OH Digitale Dienste v1.2, paras 87 to 95). So the app asks once at first launch,
  with two equal choices ("Share anonymous counts" / "Don't share"), no
  preselection and no repeated nagging, and the answer can be changed in
  settings at any time. This matches the strictest EU open-source practice: KDE
  (KUserFeedback, always opt-in, no unique ID), Nextcloud's usage survey, GNOME and
  Element. Firefox and Proton count by default, but they rely on readings German
  regulators have not accepted.
- **Counts stay honest despite opt-in:** every report says it counts only Macs that
  agreed, so it is a lower bound. A Mac that declines sends nothing at all, not even
  its answer, so the share that agreed is not measured; the reports set actives
  against real downloads (3.2) as the only comparison.
- **Update checks stay separate:** Sparkle's update check is minimal (system
  profiling stays off, `SUEnableSystemProfiling` unset), it is not used for
  counting, and it keeps its own switch.
- **Open questions for professional legal review,** recorded in
  `webapp/apps/web/docs/legal-review.md`, not blocking the opt-in design:
  § 25(2) Nr. 2 for the update check; whether a free download counts as a digital
  service; the Art. 6(1)(f) balance for the transient IP; and the Cyber Resilience
  Act's future rules on default-on security updates.
- Nothing is shared with third parties. Cloudflare already delivers the files;
  the counts stay on our servers.

## 6. Requirements

- **R1** The app's daily signal (3.1): local date guard, fixed fields, an opt-in
  first-launch choice with two equal buttons and a settings switch; unit tests for once-a-day, the week and month
  flags across boundaries, and the off switch.
- **R2** The server endpoint: validation against fixed lists, counters only, no IP
  in logs (tested), rate limit, and an OpenAPI contract with tests.
- **R3** Real downloads (3.2): a daily Cloudflare import into the CMS and
  daily-salted unique downloads at `/download`; tests prove the salt is never
  persisted.
- **R4** The download source (3.3): `via` on download links, normalized to a
  domain or a fixed name, with UTM precedence; journey tests.
- **R5** The CMS views (section 4), with stated limits.
- **R6** Privacy policy updates and the legal-review entry.
- **R7** Version adoption and update speed (3.4) in the CMS, and the release
  routine (3.5) as a CLI report (`hush-cms usage release <version>`), so an agent
  or the owner gets the same numbers after each release.

## 7. Rollout

1. R2 and R4, website and server only: source attribution starts right away.
2. R3: needs read access to Cloudflare analytics for `updates.clemii.com`.
3. R1 in the next app release, with R6 published before that release.
4. R5 and R7 as the data arrives.
