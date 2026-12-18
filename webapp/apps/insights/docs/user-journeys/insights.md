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
| Unique downloads | Not counted yet (PRD R3): the tile says so. | US Pacific |
| Files delivered | DMG files delivered from updates.clemii.com (counter, `dmg`), summed. | UTC |
| Installs checking in | Macs that checked for updates (counter, `appcast_check`, deduplicated per day), the average per day of the period. Days are never linked. | UTC |
| Downloads by source | Each download in one bucket, adding up to the download clicks. A download's source is its link's campaign tags, or else the source its download link carried (`via`, PRD R4, from 18 December 2026): Product Hunt (tagged `producthunt` or from producthunt.com), Search (a search channel), Direct (no referrer), Other sources (other tags and sites). Without either: Articles if it started on a post, else Source unknown (earlier downloads, and visitors who ask not to be tracked). | US Pacific |
| Version share | Per UTC day with at least 5 installs: the share of each version whose count is shown (see the rows rule). | UTC |
| Update speed | Per release: the share on it or a newer version 1, 3 and 7 days after its release day (left out when the part on it or the rest is 1 to 4), and the days until 50% and 90%; "before counting" when reached before the counter's first day, "not yet", or "no data". | UTC |

Rules for every number: a range is complete days (last 7, 30 or 90 UTC days,
or custom, at most a year), compared with the same number of days before it.
A source that lags the range by up to 3 days (the CMS imports US Pacific
days) shows its last complete days, both periods moved back alike, and says
so. A day outside a source's coverage is unknown, never 0. Absolute number
first, change second; a percentage only from a base of 20; no change when
either side is hidden. Any count from 1 to 4 shows as `<5` and leaves the
server only as `<5`; 0 stays 0, as it describes nobody. Counts that add up to
a total that is shown (the days of a KPI, the sources of a period or a day,
the versions of a day) are a row: beside each `<5`, more counts show as
`hidden`, smallest first, until the hidden ones are two or more and add up to
5 or more, so the total minus the rest never gives a small count back
(complementary suppression). Stacked bars draw the hidden ones together, so
a bar reaches its day's total. Lines are straight between counted days, with
a dot on each; a day without numbers is a gap. Email links reach one reader
each, so their clicks and downloads follow the `<5` rule; other links are
public placements and show exact campaign totals.

## Scenarios

| ID | Scenario | Evidence |
| --- | --- | --- |
| INSIGHTS-001 | Signed out, every page answers 401 with the GitHub sign-in page only (no script, no number); the API, the page's files and its OpenAPI document answer 401. | `tests/insights.e2e.ts`, `server/api.test.ts` (INSIGHTS-API-001) |
| INSIGHTS-002 | Signed in, the dashboard shows five KPI tiles in funnel order (number, change, the period before, a sparkline, its days), then the funnel with what reaches each next step, downloads by source (stacked bars, a legend whose entries hide and show their series, the buckets with their change, campaigns and referring sites, a campaign named by its tracked link), downloads to installs, installs by version, version shares and update speed, the posts that drive downloads, and the annotations. Every block names its days and its limits, and every chart has its numbers under "Show the data". A tile opens its own page with every day and the period before dashed over it. | `tests/insights.e2e.ts` |
| INSIGHTS-003 | The range (7, 30, 90 days or custom) and "Compare to previous period" apply to every block, stay in the address, and survive a reload and moving between pages. | `tests/insights.e2e.ts` |
| INSIGHTS-004 | Before the update counter is configured, its KPIs and blocks say "No data yet: counting starts when the update counter is live." while the website's numbers still show; a source that fails says so and the rest of the dashboard stays. | `tests/insights.e2e.ts`, `server/api.test.ts` (INSIGHTS-API-003) |
| INSIGHTS-005 | Links lists every tracked link (archived ones behind "Show archived") with its copyable short link, place, path, campaign, content, day made, clicks and downloads over the range, sortable. New link checks the CMS's own rules (`@clemii/links`) field by field before sending, shows the CMS's refusal (a reused short code, a duplicate), and ends with the short link and a copy button. A link made before short links gets its code; archiving asks first and keeps the short link working. | `tests/insights.e2e.ts`, `src/lib/link-form.test.ts`, `server/api.test.ts` (INSIGHTS-API-004) |
| INSIGHTS-006 | The owner adds an annotation (a UTC day and one line), sees it on every chart's time axis and under it as text, edits and deletes it (after a confirmation); the CMS keeps each change in its History. The Product Hunt launch (13 December 2026) is there from the start. | `tests/insights.e2e.ts`, `apps/cms/tests/insights.test.ts` (CMS-INSIGHTS-003) |
| INSIGHTS-007 | Days are calendar days end to end, never read as local time: in Los Angeles, Berlin and Auckland an annotation on 13 December reads "13 Dec 2026", its marker sits on the 13 Dec tick, the range header reads "10 Dec to 16 Dec 2026 (UTC)", and the data table has its row. | `tests/insights.e2e.ts`, `src/lib/format.test.ts` |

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
  owner's choice.

## Gaps

- Suppression is per row. Numbers from different blocks (campaign rows
  against the Product Hunt source, posts against Articles, a source's days
  against its period total) can still be combined to narrow a small count.
  Only the owner sees Insights; closing this fully would need suppression
  across every table at once, which no block needs yet.

- Unique downloads wait for PRD R3. Sources from `via` exist only from 18 December 2026; earlier untagged downloads stay Source unknown.
- The update counter's contract (`server/counter.ts`) is checked against a fake;
  check it against the live counter when it ships.
- The GitHub OAuth round trip is tested with a stubbed exchange; sign in once
  on insights.clemii.com after the first deploy.
