# Privacy-first usage counts

**Status:** approved by the owner, 2026-12-18; revised the same day: active installs and
versions are counted from the update checks the app already makes, with no in-app
signal. In-app telemetry is deferred.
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
- **Honest and visible.** The privacy policy states exactly what is counted and how
  to turn automatic update checks off, and clemii is open source, so anyone can check.
- **Standard methods** that privacy-focused analytics already use (Plausible,
  Umami, TelemetryDeck), and no invented ones.

## 3. What is counted

### 3.1 Active installs and versions, from the update checks

Every installed clemii already asks `updates.clemii.com/alpha/appcast.xml` whether a
new version exists. Automatic checks are on by default (`SUEnableAutomaticChecks`,
`SUAutomaticallyUpdate` in `Info.plist`), Sparkle checks once a day by default
(`defaultUpdateCheckInterval` in `SPUUpdaterSettings.m`, "1 day") while the app runs,
and every check sends `User-Agent: clemii/<version> Sparkle/<version>`
(`SPUUserAgent+Private.m`). System profiling stays off.

A small Cloudflare Worker in front of the appcast counts these requests and passes
the file through unchanged. Nothing is added to the request and nothing new is read
on the Mac; the app does not change.

Stored per UTC day, as totals only:

| Count | From |
|---|---|
| Installs that checked in | requests, deduplicated per day (below) |
| Per app version | the version in the User-Agent, matched to the release catalog |
| Update ZIPs delivered per version | requests for `clemii-<version>-...zip` |

Deduplication within a day uses the standard method of privacy-focused analytics
(Plausible): a hash of IP address and User-Agent with a salt that changes every day
and is never stored, kept only in the Worker's memory or a store that expires the
same day. Nobody can be recognised from one day to the next. Weekly and monthly
installs are reported as sums of daily counts with their known overlap, or as
the peak day, never by linking days.

Known limits, stated on every chart: it counts Macs where clemii ran and could reach
the server, not whether someone dictated; installs with automatic checks turned off
are not seen; several Macs behind one network address on the same day can count as
one; a reinstall looks like a new install.

In-app telemetry (usage depth, feature use) is deferred. If it is added later, it is
its own decision with consent, as section 5 explains.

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

No new data is needed: every update check already carries the version (3.1), and every
release has a publish time (`macos/release-notes`, the Sparkle appcast).

- **Version share:** the share of installs that checked in on each version per day.
- **Update speed per release:** the share of installs that checked in on the new version
  1, 3, 7 and 14 days after it shipped, and the days until 50% and 90% are on
  it.
- **Stragglers:** installs still on a version more than two releases old. The update
  check carries no macOS version, so a build that drops support for a system shows only
  as installs that stop moving to newer versions.

These are shares of anonymous daily totals, so no user is ever followed from one
version to the next.

### 3.5 A repeatable privacy-first measurement process

Like the hush-seo skill's routine for articles, each release gets the same
check:

1. When a release ships, record its publish time and the starting version shares.
2. At day 1, 3, 7 and 14, report the update speed (3.4), downloads by source (3.3),
   and installs that checked in against the previous release's curve, using only the stored totals.
3. Flag deviations: slower adoption than the last three releases, a rise in
   more stragglers than after earlier releases, or downloads without a matching rise in installs that check in
   (a failed install or a broken first launch).
4. Every new metric goes through a privacy check before it is added: does it
   need an identifier, a new field or a free-text value? If so, it is not added
   until the owner approves it and the privacy policy says so.

## 4. What the owner sees

These numbers live in a separate executive dashboard, not in the CMS (which stays a
content tool): a small app in the monorepo behind the same owner sign-in, reading
only aggregates through an API, with journey tests. It shows, in funnel order:
visitors, downloads by source, files delivered, installs that checked in, versions in
use, update speed per release and stragglers. Any value below 5 is shown as "<5"
(Apple uses this threshold in App Store Connect's privacy rules). Every chart states
what it counts and its limits.

## 5. Legal and policy

- **Privacy policy (EN and DE):** a section "What clemii counts" stating that the
  update check sends the app version, that we count update checks and downloads as
  daily totals, how duplicates are removed without storing IP addresses, and how to
  turn automatic update checks off.
- **Why no consent is asked for counting:** the update check exists for security
  updates and happens anyway; counting adds nothing to the request and accesses
  nothing new on the device (§ 25 TDDDG, Art. 5(3) ePrivacy, concern access to the
  device). What remains is our server's brief processing of the IP address to remove
  duplicates, which the daily salt keeps from identifying anyone: legitimate
  interest, Art. 6(1)(f) GDPR, with aggregates only.
- **In-app telemetry stays deferred.** Research for this PRD found that German law has
  no exemption for usage counting by the app itself (§ 25 TDDDG; EDPB Guidelines
  2/2023 v2.0 paras 33, 53, 55; DSK OH Digitale Dienste v1.2 paras 87 to 95), and the
  strictest EU open-source practice is opt-in (KDE KUserFeedback, Nextcloud, GNOME,
  Element). If it is ever added, it is opt-in.
- **Open questions for professional legal review,** recorded in
  `webapp/apps/web/docs/legal-review.md` and not blocking: whether the update check
  itself falls under § 25(2) Nr. 2 (the DSK says update functions can need consent,
  OH para 22, and treats security components as part of the basic service, para 74);
  the Art. 6(1)(f) balance for the transient IP; whether a free download counts as a
  digital service; and the Cyber Resilience Act's rules on security updates.
- Nothing is shared with third parties beyond Cloudflare, which already delivers the
  files.

## 6. Requirements

- **R1** Update-check counting (3.1): the Cloudflare Worker in front of the appcast and
  the update ZIPs, daily-salted deduplication, totals per day and version, no IP or
  User-Agent stored; tests prove the salt and addresses are never persisted and the
  appcast passes through byte for byte.
- **R2** Dropped: no in-app signal endpoint while in-app telemetry is deferred.
- **R3** Real downloads (3.2): DMG deliveries counted by the same Worker, plus
  daily-salted unique downloads at `/download`.
- **R4** The download source (3.3): `via` on download links, normalized to a
  domain or a fixed name, with UTM precedence; journey tests.
- **R5** The executive dashboard (section 4).
- **R6** Privacy policy updates and the legal-review entry, published before R1 counts.
- **R7** Version adoption and update speed (3.4), and the release routine (3.5) as a
  CLI report, so an agent or the owner gets the same numbers after each release.

## 7. Rollout

1. R4, website only: download sources start right away.
2. R6, then R1 and R3: needs Cloudflare access for `updates.clemii.com`. Works for
   every installed version, including releases before this PRD.
3. R5 and R7 as the data arrives.
