# Public discovery journey

A search crawler or social preview fetcher can read public clemii pages without
running JavaScript. Human visitors hydrate the same content and retain the
existing entrance, WebGL, reduced-motion and mobile-download experiences.

## Invariants

- The catalogue owns canonical URLs, titles, descriptions and indexing policy.
- Initial HTML contains the actual page heading, copy and navigable links.
- Each public URL supplies its own Open Graph and X preview with a public image.
- Only actual language equivalents receive reciprocal hreflang links.
- Structured data reflects visible product facts, without invented reviews.
- Private proofs are client-only, noindex and no-store. Neither their contents
  nor their fragment keys enter HTML generation, sitemaps, llms.txt or previews.
- Legal drafts and private release pages remain noindex/no-store even though
  their publicly accessible documents are prerendered for readability.
- Unknown URLs return 404. Server HTML is not replaced with a crawler-only page.
- The Content Security Policy is preserved, including script-src 'self'.

## Evidence

`tests/search-discovery.spec.ts` covers these scenarios on Chromium, mobile and
WebKit:

- SEARCH-001: JavaScript-disabled visitors can read each public heading, find
  navigation, obtain distinct metadata, and fetch both 1200 x 630 preview images.
- SEARCH-002: React hydrates pages without CSP errors, lost content or hydration
  mismatches. Existing entrance/mobile/proof journeys verify interactive behaviour.
- SEARCH-003: Discovery files contain only indexable public destinations;
  private responses retain their headers; unknown URLs return 404.
- SEARCH-004: Every page links the favicon as ICO (48 px), SVG and 96 px PNG
  plus a 180 px Apple touch icon; the home page names the site (WebSite) and
  its publisher with a 512 px logo (Organization), which articles reuse.
- SEARCH-005: Each indexable tool page (`toolPaths` in `shared/site.ts`) has the
  date of its last real change in the source, and the sitemap gives it as
  `lastmod`. `server/tool-pages.test.ts` fails for a tool page without a date.
- SEARCH-006: A page's address with a trailing slash (`/de/`) answers 301 to the
  page in one step, keeping the query string. Only the catalogue's pages
  redirect, each to its fixed path; unknown paths, files, the API and proof
  links are unchanged (`server/http/trailing-slash.test.ts`).
- SEARCH-007: Without JavaScript, the footer of every page links to the free
  tools in the page's language, and the home page names both once in its content
  (`tests/footer.spec.ts`).

Update the catalogue and this contract when adding a public page. See
`../search-discovery.md` for generation, deployment and ongoing search measurement.
