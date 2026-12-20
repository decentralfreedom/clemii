# Insights journeys

**Outcome:** the owner sees, in one place and in funnel order, how many people
visit clemii.com, download clemii, and run it, and which versions they run,
without anyone being identified (PRD: `docs/explanation/privacy-first-usage-counts.md`, R5).
The owner also manages the tracked go.clemii.com links and the annotations on
the time axis.

**Starting state:** the owner's GitHub id is in `INSIGHTS_ADMIN_GITHUB_IDS`.
The CMS has imported Umami's days; the update counter may or may not be live.

## KPIs as shipped

| KPI | Definition | Days |
| --- | --- | --- |
| Page views | Every page view on clemii.com (Umami, imported by the CMS), summed over the period. Not visitors: summed over days they would count a person once a day. | US Pacific |
| Download clicks | Clicks on Download, repeats included, summed. | US Pacific |
| Unique downloads | Not counted yet (PRD R3): its headline number is left out until it is, and How we count says so. | US Pacific |
| Files downloaded | DMG files delivered from updates.clemii.com (counter, `dmg`), summed. | Counter |
| Active installs | Macs that checked for updates (counter, `appcast_check`, deduplicated per day): each day's total, and the average per counted day of the period. The dashboard's headline number shows the latest counted day's total ("93", "19 Dec · avg 46") with the period's average beside it, and its chart every day; when the latest day is hidden it shows the average, marked "avg per day", and its info says why; the metric page shows both. Several Macs behind one network on one version count once on a day, and a Mac that changes network on a day can count twice. Days are never linked. Before alpha 17 clemii checked only when someone chose Check for Updates… (release notes of 0.1.0-alpha.17), so Macs on older versions are mostly missing until they update. An update check carries no source, so installs are never split by channel. | Counter |
| Updates | Update downloads started (counter, `zip` and `delta`), summed per day, by the release they update to: a ZIP by the build in its file name (`0.1.0-alpha.17-build.26`), a delta by the build it updates to (`26-23`), matched to the release catalog by build; a build outside the catalog or a name the counter could not read is Other versions. A range request counts once, from byte 0; a retry or a repeat counts again, and repeats within a day are merged only while the counter's memory of the day holds, so it is an upper bound. Not installs, not Macs. DMGs are new installs or reinstalls and stay under Files downloaded. | Counter |
| Downloads by source | Each download in one bucket, adding up to the download clicks. A download's source is its link's campaign tags, or else the source its download link carried (`via`, PRD R4, from 18 December 2026): Product Hunt (tagged `producthunt` or from producthunt.com), Search (a search channel), Direct (no referrer), Other sources (other tags and sites). Without either: Articles if it started on a post, else Source unknown (earlier downloads, and visitors who ask not to be tracked). | US Pacific |
| Source share | A source's download clicks as a share of all of them, only from 20 clicks and a shown count. | US Pacific |
| Change per source | Only when the period before starts on or after 18 December 2026, when sources began to be recorded; before that a change would show when recording began, not a change in traffic. Campaigns, links and sites follow the same rule. | US Pacific |
| Leading source | The source with the most download clicks, named only when the period starts on or after 18 December 2026 (before that every untagged click counts as Articles or Source unknown); with it, how many clicks have no recorded source, and, when changes per source are shown, the source that rose most. Never Source unknown, never a `<5` or hidden count. | US Pacific |
| Before and after an annotation | Download clicks (and page views) in the days from the annotation's day on, against as many days before it: at most 7 a side, as many as were counted on both sides, none unless both sides were counted in full. The annotation's day is read as the US Pacific day of that date, and the line says "US Pacific days". A comparison, not proof of cause. | US Pacific |
| Posts per 100 views | A post's downloads per 100 of its page views, only from 20 page views. | US Pacific |
| Funnel rate | A step per 100 of the step before, only over US Pacific days both counted, only from a base of 20 on those days; when those days are fewer than a step's own, the rate names them ("13 Dec to 17 Dec 2026, the days both were counted"). Clicks to files covers only the counter's US Pacific days; when it has none in the period, it reads "No rate: different day boundaries (US Pacific and UTC)", each step with its own total and days. A bar is drawn to scale against page views only for a step counted on as many US Pacific days; otherwise it reads "Not to scale: UTC days" or "Not to scale: partly UTC days" (page views are US Pacific days). | US Pacific |
| Version share | Per day with at least 5 installs: the share of each version whose count is shown (see the rows rule). | Counter |
| Update speed | Per release: the share on it or a newer version 1, 3 and 7 days after its release day (left out when the part on it or the rest is 1 to 4), and the days until 50% and 90%; "earlier" when reached before the counter's first day, "not yet", or "no data". | Counter |

Days: every number is reported in one time zone, US Pacific
(America/Los_Angeles), like Google Search Console and the CMS's imports. The
update counter counted UTC days until its switch on 23 December 2026
(`pacific_days_since` in its answer, `counter.pacificSince` in the dashboard;
"Counter" in the table above): its earlier days stay UTC days, and its
22 December ran 32 hours, from UTC midnight to Pacific midnight, so it counts
more than a usual day. A counter that names no basis counts UTC days only.

Rules for every number: a range is complete days (last 7, 30 or 90 US Pacific
days, or custom, at most a year; 30 by default; the last complete day is
yesterday in Los Angeles, which is complete for the counter's UTC days too),
compared with the same number of days before it (on by default).
A source that lags the range by up to 3 days (the CMS imports US Pacific
days) shows its last complete days, both periods moved back alike, and says
so. A day outside a source's coverage is unknown, never 0. A period that
starts before a source began counting (or ends after it stopped) is summed
over its counted days only, and every number from it is labelled with those
days ("21 Nov to 18 Dec 2026, US Pacific days; counting started 21 Nov"),
never as the whole period; its charts still show the whole period, the days
not counted as gaps. It is compared with the period before only like for
like, when both were counted on the same number of days; otherwise the
number shows without a change and says why ("No comparison: the previous
period was before counting started."). A source with no counted day in the
period shows no number, as before. Absolute number
first, change second; a percentage only from a base of 20; no change when
either side is hidden. Any count from 1 to 4 shows as `<5` and leaves the
server only as `<5`; 0 stays 0, as it describes nobody. Counts that add up to
a total that is shown (the days of a KPI, the sources of a period or a day,
the versions of a day) are a row: beside each `<5`, more counts show as
`hidden`, smallest first, until the hidden ones are two or more and add up to
5 or more, so the total minus the rest never gives a small count back
(complementary suppression). A day whose total is hidden or `<5` in its
period's row shows none of its parts (versions, sources) as a number, so
they cannot add it back up; a latest day that is hidden is left out. Stacked bars draw the hidden ones together, so
a bar reaches its day's total. Lines are straight between counted days, with
a dot on each; a day without numbers is a gap. A single line draws a
"<5" day as a soft band up to 5 and a hidden day as a hatched column, both
named in the legend and the tooltip, so a counted day never looks empty;
with fewer than three counted days the chart shows those days as numbers
("Under 5", "Hidden") instead of a nearly empty axis. A US Pacific day and the UTC
day of the same date are different hours, so a website number and a counter
number from one of the counter's UTC days are never divided into each other,
drawn on one date axis or compared day against day; from the counter's
switch on, both are US Pacific days and are set against each other (clicks
to files). The page names US Pacific days once, in the line under its
title; each panel's info and each headline number's info name its days
("12 Dec to 18 Dec 2026, UTC days to 12 Dec, US Pacific from 13 Dec" across
the switch), a number that covers fewer days than the period says so ("21
Nov to 19 Dec", "Only 18 Dec"), a chart's tooltip names each day's basis, and a
table across the switch adds it to each day. Email links reach one reader
each, so their clicks and downloads follow the `<5` rule; other links are
public placements and show exact campaign totals.

## Scenarios

| ID | Scenario | Evidence |
| --- | --- | --- |
| INSIGHTS-001 | Signed out, every page answers 401 with the GitHub sign-in page only (no script, no number); the API, the page's files and its OpenAPI document answer 401. | `tests/insights.e2e.ts`, `server/api.test.ts` (INSIGHTS-API-001) |
| INSIGHTS-002 | Signed in, the dashboard opens on the last 30 days, compared with the 30 before, in a frame with a sidebar (Dashboard, Links; a menu that slides over the page on a phone) with the account menu at its foot like the CMS's (the GitHub login, the appearance and Sign out; never in the header). One line under the title names the period, "US Pacific days" (the one time zone every number is reported in), the period it is compared with and how far each source has counted ("Data to 19 Dec; website to 18 Dec"); beside it "How we count" opens a dialog with the days (including the update counter's UTC days before its switch), what each number counts and its limits, grouped as the app and the website, and the rules for every number (separate counts, never linked; a change only like for like; a percentage only from a base of 20; 1 to 4 as <5 and hidden counts; unknown is never 0). Then one panel: the headline numbers as one row, "The app" (Active installs, Updates, Files downloaded) apart from "The website" (Page views, Download clicks), each with its number and its change against the period before only when the periods compare like for like (a short note such as "21 Nov to 19 Dec" when it covers fewer days than the period); Active installs shows the latest counted day with the average beside it. Under them one large chart of the chosen number, Active installs first: choosing another number redraws it; clicks and installs are never one chart. Its tooltip names each day's hours and the annotations of that day (small markers on the axis); "Open" leads to the number's own page; "Show the data" has every day, for Active installs and Updates with each version. Each number's info button (a popover reachable by keyboard) holds what it counts, its days, why it is not compared and its limits. Then the funnel (page views, download clicks, files downloaded as bars to scale or "Not to scale", the rate between steps with the biggest drop in red, active installs apart as the installed base), and panels as lists whose bars fill behind their labels: sources (clicks, share, change once comparable), campaigns and links, posts (views and clicks), annotations (add, edit, delete, with the clicks before and after each), versions (the latest day's Macs and share per version, newest first) and update speed (day 1, 3 and 7, and days to 50% and 90%; a share left out reads "–"). Each panel's days, limits and detail are in its info popover, it has an address (`#sources`), and its per-day breakdown is under "Show the data", a dialog with the table and a CSV file of exactly that table. Nothing opens or closes inside the page: caveats, definitions, tables and the phone menu lie over it, so the page never shifts. A number's own page has every day and the period before dashed over it. | `tests/insights.e2e.ts`, `server/kpis.test.ts`, `src/lib/csv.test.ts`, `src/lib/format.test.ts` |
| INSIGHTS-003 | The range (7, 30, 90 days or custom; 30 by default) and "Compare to previous period" (on by default) apply to every block, stay in the address, and survive a reload and moving between pages; a link to a block (`/?range=7d#versions`) opens at it; a new range keeps the numbers in view, dimmed, until its own arrive. "Copy a link to this view" copies the address. | `tests/insights.e2e.ts` |
| INSIGHTS-004 | Before the update counter is configured, its numbers (files, installs, updates) read "No data yet" in words, never a dash, their info and the versions and update speed panels say "No data yet: counting starts when the update counter is live.", and the chart opens on page views, while the website's numbers still show; a source that fails says so and the rest of the dashboard stays. | `tests/insights.e2e.ts`, `server/api.test.ts` (INSIGHTS-API-003) |
| INSIGHTS-005 | Links lists every tracked link (archived ones behind "Show archived") with its copyable short link, place, path, campaign, content, day made, clicks and downloads over the range, sortable. New link checks the CMS's own rules (`@clemii/links`) field by field before sending, shows the CMS's refusal (a reused short code, a duplicate), and ends with the short link and a copy button. A link made before short links gets its code; archiving asks first and keeps the short link working. | `tests/insights.e2e.ts`, `src/lib/link-form.test.ts`, `server/api.test.ts` (INSIGHTS-API-004) |
| INSIGHTS-006 | The owner adds an annotation (a day and one line), sees it as a small marker on every chart's time axis, named in the tooltip and in the chart's text alternative, edits and deletes it (after a confirmation); the CMS keeps each change in its History. The Product Hunt launch (13 December 2026) is there from the start. | `tests/insights.e2e.ts`, `apps/cms/tests/insights.test.ts` (CMS-INSIGHTS-003) |
| INSIGHTS-007 | Days are calendar days end to end, never read as local time: in Los Angeles, Berlin and Auckland an annotation on 13 December reads "13 Dec 2026", its marker sits on the 13 Dec tick, the period line reads "10 Dec to 16 Dec 2026 · US Pacific days", and the data table has its row. | `tests/insights.e2e.ts`, `src/lib/format.test.ts` |
| INSIGHTS-009 | Across the update counter's switch (the fixture's counter names its first US Pacific day 5 days before yesterday), its numbers' and panels' info read "UTC days to …, US Pacific from …" (the header still names US Pacific days once, and How we count names the switch); clicks to files is a rate over only the counter's US Pacific days, naming them; the files bar is "Not to scale"; the chart's tooltip names each day "UTC" or "US Pacific", and its table marks each day (UTC) or (US Pacific). Once every counter day is a US Pacific day, clicks to files is a rate over every day both counted. A counter that names another time zone is an error, never relabelled. | `tests/insights.e2e.ts` (INSIGHTS-002), `server/api.test.ts` (INSIGHTS-API-003), `server/kpis.test.ts` |
| INSIGHTS-008 | On a fresh install (the website counted from 21 November, the update counter from 18 December on UTC days, naming no switch, the last 30 days from 19 November), every headline number (a count of 1 to 4 as <5), the funnel and the panels show the numbers of their counted days. A number shows no change and a short note, "21 Nov to 18 Dec" or "Only 18 Dec"; its info names the days ("21 Nov to 18 Dec 2026, US Pacific days; counting started 21 Nov" or "18 Dec 2026, UTC days; counting started 18 Dec") and why: "No comparison: the previous period was before counting started."; Active installs name their latest day "(UTC)"; the files step is not drawn to scale against page views, reads "Only 18 Dec", and has no rate from the clicks ("No rate: different day boundaries (US Pacific and UTC)"). | `tests/insights.e2e.ts`, `server/kpis.test.ts`, `server/api.test.ts` (INSIGHTS-API-003), `src/lib/format.test.ts` |
| INSIGHTS-010 | The update counter's first two days in the shape production showed them (a made-up 3 Macs, then 23; UTC days; tests/fixtures.ts, sparseStart): the days read "<5" and "hidden", because the shown average (13, so a total of 25 to 27) minus a shown second day would narrow the first day's 1 to 4 (complementary suppression, `server/kpis.ts`). Active installs shows "13 avg per day" and "18 to 19 Dec", its info says the latest day is hidden and why; the chart shows the two days as "Under 5" and "Hidden" (UTC) instead of an empty axis, and its table has "<5" and "hidden" as the server sent them. | `tests/insights.e2e.ts`, `server/kpis.test.ts` |

## Invariants

- **Owner only, least privilege.** Insights' own OAuth App, state and PKCE,
  an allowlist re-checked on every request, a signed `__Host-` cookie
  (12 hours idle, 7 days at most); unsafe requests only from its own origin.
  Its CMS tokens can read numbers, change links and change annotations, and
  nothing else: never a post (`apps/cms/tests/insights.test.ts`).
- **Counts, not people.** Only daily totals reach Insights; nothing per
  person is shown or possible: no person profiles, paths, lifecycle,
  per-user retention, session replay or cohorts.
- **Valid numbers.** Complete days only, unknown is not zero, each source's
  days named, and every block states its limits.
- **Accessible.** Charts are labelled and have their numbers in tables;
  legends are toggle buttons with `aria-pressed`; light and dark follow the
  owner's choice. Chart colours are Insights' own categorical set, checked
  with a colour-blindness validator for every neighbouring pair in light and
  dark, with dark steps chosen for the dark surface; the hidden part of a bar
  is hatched, not coloured.

## Gaps

- Suppression is per row. Numbers from different blocks (campaign rows
  against the Product Hunt source, posts against Articles, a source's days
  against its period total) can still be combined to narrow a small count.
  The before-and-after sums around an annotation are one more such total:
  differenced against the shown days, they can narrow a hidden day.
  Only the owner sees Insights; closing this fully would need suppression
  across every table at once, which no block needs yet.

- Unique downloads wait for PRD R3. Sources from `via` exist only from 18 December 2026; earlier untagged downloads stay Source unknown, and changes per source show only once both periods start on or after that day.
- How many download clicks become files downloaded is shown only from the
  update counter's switch to US Pacific days (23 December 2026): its earlier
  UTC days have no valid rate against US Pacific clicks.
- The funnel cannot be split by channel: page views are not imported per source, and update checks carry none. Only download clicks are split by source; the page says so instead of estimating.
- Website visitors per day are not shown: Umami's visitors are not imported by the CMS yet. That import is the next step.
- The update counter runs only on `alpha/clemii*` (and `appcast.xml`, `downloads/*`): an update archive named `hush…` would not be counted.
- The update counter's contract (`server/counter.ts`) is checked against a fake;
  check it against the live counter when it ships.
- The GitHub OAuth round trip is tested with a stubbed exchange; sign in once
  on insights.clemii.com after the first deploy.
