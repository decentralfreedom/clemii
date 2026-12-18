# Private alpha download journey

This document defines the public download and first-launch experience for clemii testers.

## Goal

Visitors see only builds that are ready for distribution. Earlier unnotarized builds and their Terminal workaround have been withdrawn. The current download is always the newest release the website lists: the release workflow lists a release only once its notarized download is published and verified, so no document or test names it. Alpha.13, build 22, opened a selected clemii message in the composer again instead of an earlier hidden draft. Alpha.12, build 21, brought the new composer with one sheet and one action, and the Verified Messages display name saved as you type. Alpha.11, build 20, kept secrets only in the data protection keychain, so macOS no longer asks for the login password. Alpha.10, build 19, was the first clemii build: a new name and look, the assistant's voice set up on every Mac and meetings on the day you name. Alpha.9 made the assistant switch also stop ⌃ Fn and let local models leave memory while unused. Alpha.8 made the assistant say it is an AI, talk in English and start with ⌃ Fn on the ChatGPT plan. Alpha.7 added vocabulary taught by voice, Live Write's app list and the optional ChatGPT plan. Alpha.6 made the persona editor follow Light and Dark mode. Alpha.5 restored the Finder installer layout. Alpha.4 remains in the release history as the first notarized alpha. The notes name the full public release as a future intention; clemii is already open source, so no note promises that for the future.

## State flow

```text
Page served
  -> the server reduces the page's Referer to a source and puts it on the page's download links
Download selected
  -> /download?from=<page>&via=<source> counts the download and redirects (302, no-store)
  -> release metadata selects the immutable notarized build
  -> browser downloads that exact DMG; the visitor stays on the page
  -> tester moves clemii to Applications and opens it normally
```

## Trust invariants

- An empty release catalog is a supported state. Download actions lead to the availability page.
- Removed and unknown release URLs return HTTP 404 with no indexing and no caching.
- Never present Terminal commands to remove quarantine or bypass Gatekeeper.
- Removing old instructions does not imply that an old build was notarized.
- Each release's notes live in one file, `macos/release-notes/<version>.md` (its README describes the format). The website lists a release only once that file says `published: true`, which is set only after Apple accepts the distributed artifact, its ticket is stapled, installation is checked, and the immutable public download is verified.
- The public download URL must return a DMG, never an HTML error page.
- Publish immutable update archives before the appcast and publish the stable DMG alias last.
- Download buttons point to `/download?from=<page path>`, which counts the download (PRD R10: "downloads" means a download started) and answers `302` with `Cache-Control: no-store` to the exact immutable DMG. The redirect target never carries a query string, and `/download` never redirects anywhere else: an empty catalog leads to `/releases`.
- Counting never delays or blocks the download. It is off unless Umami is configured, honours Do Not Track and Global Privacy Control, counts one client at most five times a minute, and sends Umami only the page path, the browser's User-Agent and the IP address shortened on the server to its network (IPv4 /24, IPv6 /48), from which Umami derives country, region and at most city. The full address never leaves the server. With Umami configured, the server also counts page views of real browser navigations (`Sec-Fetch-Dest: document`, no `Sec-Purpose` prefetch or prerender, HTML 200 only, 60 a minute per client), with the same address handling and the referrer's origin. There is no browser tracker, so nothing is counted twice and no script runs in the browser.
- Where a download comes from (`via`) is worked out on the server when it sends a page, never stored: from the page's Referer, only a fixed name for known search engines, assistants and social sites (`google.com` for every Google domain, `x.com` for `t.co`) or else the registrable domain under a public suffix, never a path, query or subdomain. No Referer is `direct`; a visit from clemii's own pages (`Sec-Fetch-Site: same-origin` or `same-site`, as this site sends no Referer) or from clemii.com or behu.sh has no source; anything that is not a web address with a public domain (an app's `android-app://`, an IP address, localhost) is dropped. The served page carries it in its download links and in a `clemii-download-source` meta tag for buttons its script renders, so it lives only in that page: no cookie, no browser storage, and the next page of the site, opened as a new document, does not know it. Do Not Track or Global Privacy Control means no source at all. Campaign tags take precedence: a page opened through a tagged link passes its tags and no `via`, and `/download` ignores `via` next to tags. `/download` records only a `via` that its own normalisation would produce, as `?via=<source>` on the event's page.
- The immutable DMG must use `Content-Disposition: attachment` and one-year immutable caching.
- Serve the mutable appcast and stable DMG alias with `Cache-Control: no-store` and a Cloudflare cache bypass rule.
- Future updates must be accepted only after Sparkle verifies their EdDSA signature.
- No Cloudflare R2 credential may be embedded in the web app, Coolify configuration, or macOS app.

## Scenarios

### DOWNLOAD-001 - Show current download availability

Selecting a download action starts the exact DMG of the newest listed release and the visitor stays on the page: no new tab and no other page, because Safari asks "Do you want to allow downloads?" in the tab that started the download, and that question must stay in front of the visitor. The matching release notes stay one click away in the release index. The shared header offers the same current download on release pages, and the release index's heading offers it once more; a release's own page contains no redundant or older download. The release index retains the alpha.4 milestone. If the catalog is empty in the future, download actions lead to the availability page.

### RELEASES-001 - See what changed in every release

Given a visitor opens `/releases`, the page looks like the rest of clemii.com: the landing page's halos and dotted texture behind a large navy title and the brothers, the current download, and the brand's ribbon of colour. Below it a timeline lists every published release newest first: its version, date and channel beside a rail, then its title and summary, a picture of the brothers on the brand gradient, and its New, Improved and Fixed items under coloured labels. An invitation to the Discord community and the source closes the page. The header carries only the site's navigation. Pictures are sized before they load, only the first release's loads at once, and the page never scrolls sideways on a phone.

### RELEASES-002 - Read one release

Given a visitor opens `/releases/<version>`, the page shows the release's picture, its changes, its "Good to know" notes, its build and system requirements, links to the next older and newer releases, and a way back to all releases. A shared link previews the same picture.

### RELEASES-004 - Keep unverified releases off the website

A release whose notes say `published: false` is not listed, and its page returns 404.

### RELEASES-003 - Serve the release pictures

Each picture a release can wear is served as WebP for the website and as JPEG for link previews and the Discord announcement, both 1200x630.

### DOWNLOAD-002 - Retire the old installation workaround

Given a visitor opens a removed release URL, the website returns 404 and offers a way back to the release index. Neither the current release index nor removed release pages offer a Terminal command, a copy-command action, or a download of an older build.

### DOWNLOAD-003 - Serve a complete release channel

Given a release has been published, the stable DMG URL, signed archive, and appcast resolve publicly. The appcast enclosure references the exact signed archive uploaded to R2. Removing website listings does not delete objects used by existing installations.

### DOWNLOAD-004 - Count downloads for the blog funnel

Given a visitor selects a download action on any page, the button leads through `/download?from=<that page>`; the website records a `download` event for that page in Umami (when configured) and redirects to the exact immutable DMG. An invalid `from` is recorded as `/download`, and a failing Umami changes nothing for the visitor.

### DOWNLOAD-005 - Know where downloads come from

Given a visitor arrives on a page from another site, for example `https://www.producthunt.com/posts/clemii`, every download button on that page leads through `/download?from=<page>&via=producthunt.com`, already in the prerendered page, and the download event records that source. A visitor with no referrer gets `via=direct`. A page opened through a tagged link (`utm_source`, ...) passes its tags instead, and the tags win. Moving on to another page of the site, the source is not carried along; nothing is stored in the browser. A browser that asks not to be tracked gets no source.

## Test mapping

| Journey | Automated evidence |
| --- | --- |
| DOWNLOAD-001 | `tests/landing.spec.ts` checks the immutable download of the newest listed release (read from the catalogue, served by the test without reaching updates.clemii.com), download event in Chromium, the visitor staying on the page with no new tab in all browsers, the matching release notes, retained alpha.4 milestone, and that no note promises open source for the future, on desktop, mobile, and WebKit. |
| RELEASES-001 to RELEASES-004 | `tests/releases.spec.ts` on desktop, mobile and WebKit. `scripts/releases/releases.test.ts` checks the catalogue matches `macos/release-notes`, every picture exists at 1200x630, download addresses and that unpublished releases stay unlisted (RELEASES-004 in `tests/releases.spec.ts` checks their pages return 404). `webapp/packages/release-notes` tests the file format. |
| DOWNLOAD-002 | `tests/landing.spec.ts` verifies removed release URLs return 404, retain no-index/no-store headers, contain no bypass command or download link, and allow returning to the release index. |
| DOWNLOAD-004 | `server/analytics.test.ts` checks the redirect, its headers, that a phone goes back to its page uncounted, the recorded event and its fields, the shortened address, Do Not Track and Global Privacy Control (also in the page-view proxy), page views off by default, the per-client limit, an unreachable Umami and the empty catalog. `tests/landing.spec.ts`, `tests/blog.spec.ts`, `tests/proof.spec.ts` and `tests/verified-story.spec.ts` check that buttons lead through `/download?from=<page>`. |
| DOWNLOAD-005 | `server/download-source.test.ts` checks the normalisation (registrable domains, subdomains, fixed names and that each maps to itself, direct, this site and its former domain, junk), the links of a served page and `downloadPath`. `server/analytics.test.ts` checks that `/download` records a valid `via`, drops every other value, lets campaign tags win and honours Global Privacy Control. `tests/landing.spec.ts` (DOWNLOAD-005) checks a visitor from Product Hunt in the prerendered HTML and the hydrated button, no cookie or storage, no source on the next page and none with Global Privacy Control; `tests/blog.spec.ts` (BLOG-003) checks an article's source and that tags win, and the other journeys check `via=direct` without a referrer. `apps/cms/scripts/funnel-e2e.sh` (FUNNEL-001) checks with a real Umami that a download after a Google visit is counted for Google in the CMS. |
| DOWNLOAD-003 | `macos/scripts/verify-update-feed.sh` checks public feed metadata and archive availability. The release's public-download verification report records byte equality, Gatekeeper, layout and Sparkle EdDSA signature checks. `macos/Clemii/ClemiiUITests/AppUpdateJourneyTests.swift` verifies the in-app update entry point. |

## Change rule

Reproduce download failures against the public `updates.behu.sh` URLs first. Fix the narrow publish or routing fault, then verify the R2 objects, appcast signature, website journey, and in-app update entry point before announcing a release.
