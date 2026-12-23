# Blog

The blog publishes English and German articles as two independent programs:
each article targets its own market's keywords, and no article is a
translation of another. Articles live in the clemii CMS (`apps/cms`), written as
hush-seo Markdown and reviewed by the author before publishing; the website
builds them in at deploy time.

## Journeys

| ID | Journey | Test |
| --- | --- | --- |
| BLOG-001 | Read a prerendered article without JavaScript: one H1, the full body, one date in the byline ("Updated" once the article changed after publication, else "Published"), `og:type article` and `BlogPosting` data with timezone-qualified dates and the author as a `Person` identified by their author page. | `tests/blog.spec.ts` BLOG-001 |
| BLOG-002 | The article hydrates without console or page errors and stays visible. | BLOG-002 |
| BLOG-003 | Desktop gets the real download, counted for the article (`/download?from=<article path>`, DOWNLOAD-004) and for where the reader came from (`&via=<source>`, DOWNLOAD-005; a campaign link's tags win over it); phones and iPads get the "Get clemii for Mac" handoff and never a disk image (LANDING-DOWNLOAD-002). | BLOG-003 |
| BLOG-004 | Section headings carry anchors, so links into a section land there; the reader continues to a related article from the same cluster. | BLOG-004 |
| BLOG-005 | Each language lists only its own published articles. Drafts and unknown slugs return 404; the sitemap and the Atom feed list published articles only. | BLOG-005 |
| BLOG-006 | No horizontal page scrolling (tables scroll in their own box) and no runtime CSS or SVG filters (LANDING-PAINT-001). | BLOG-006 |
| BLOG-007 | The byline leads to the prerendered author page (`/authors/<id>`, `/de/autoren/<id>`) with `og:type profile`, `ProfilePage` data whose `Person` lists the author's profiles as `sameAs`, and the author's articles in that language. | BLOG-007 |
| BLOG-008 | Articles read as one centred column with no contents sidebar or menu, as on Notion, Linear and Stripe; sharing follows the text. | BLOG-008 |
| BLOG-009 | Each article has a content-versioned 1200x630 PNG shared by Open Graph, Twitter and `BlogPosting` metadata, and an 800px WebP of the same artwork on article cards. It is the article's title image (`image` in its front matter, 1200x630 or larger in that shape) when it has one, else a cover drawn from the title. A title image shows above the article text, loaded first (`fetchpriority=high`, never lazy, with width, height and WebP sizes); a drawn cover never does, since it only repeats the title. Pages allow large image previews (`max-image-preview:large`). | BLOG-009 |
| BLOG-010 | Article images show bare at column width, captioned in small centred text; the picture itself is a labelled full-size link that opens over the article (Escape or a click closes it, the reader keeps their place), including on phones. | BLOG-010 |
| BLOG-011 | The entire author card, including its padding, opens the author profile. | BLOG-011 |
| BLOG-012 | Scrolling keeps selected article text and figures intact. | BLOG-012 |
| BLOG-013 | The footer links to the editorial policy, which explains research, testing, AI use, corrections and the absence of affiliate links in both blog languages. | BLOG-013 |
| BLOG-014 | Code blocks have a localized copy button that copies the command and confirms with "Copied". Code in a language the blog knows (Swift, shell, TypeScript, JavaScript, JSON, Python) is syntax highlighted when the page is built, with no highlighting script, in colours that meet WCAG AA on the block, and named on the left of the button's band ("Terminal" for shell); other code stays plain and unlabelled. The label is never copied or selected. | BLOG-014 |
| BLOG-015 | The blog index shows a tinted header with topic filters and articles as cards with artwork, topic, summary, author and reading time. | BLOG-015 |
| BLOG-016 | The author page is laid out like the blog index: the way back, the profile (its bio at reading width) and the article cards share the index's left edge at every width, in both languages. | BLOG-016 |
| BLOG-017 | A chart written in the article (a `chart` code block of JSON, ranked bars or a scatter plot) shows as a prerendered exhibit: action title, "**metric,** unit" subtitle, inline SVG with real text and the highlight in the accent colour, notes and source, all named by the title as one image, with every number in a table under "Show the data". Panels sit side by side on wide screens and stack on phones, with no sideways scrolling and no chart text below 12px. A scatter plot labels each point beside its marker, or a little away with a leader line, and never draws a label over another label, a marker or outside the plot at any width from a 320px phone up; where a crowded plot leaves no room, the marker gets a number and the label goes in a key below the plot. The value axis has round bounds with its lowest value labelled. | BLOG-017 |
| BLOG-018 | The footer and the editorial policy's "How we test" section link to the How we compare page (`/blog/how-we-compare`, `/de/blog/so-wird-verglichen`): the method at a glance, then where facts come from (vendor pages with retrieval dates), how public user feedback is read as opinions, that other apps are not lab-tested, how the speech model benchmarks are measured (linking the `benchmarks` folder on GitHub), re-checks via the Updated date, what plays no part, clemii's own limits, the limits of the method and how to report an error. Articles may link to it, its slug is reserved, it is in the sitemap, and once both blogs exist each language's trust pages name the other as their `hreflang` alternate. | BLOG-018 |
| BLOG-019 | An article whose address changed in the CMS (slug or language) keeps its old one: the server answers it with a 301 straight to the current address, keeping the query string, and only the current address is in the sitemap. Links in other articles to the old address are rendered to the new one, and links to an article taken off the site show as their words without a link, so the build never fails for them (`links.json` from the CMS export; any other unknown link still fails the build). | BLOG-019, `scripts/blog/build-blog.test.ts`, `server/http/blog-redirects.test.ts` |

The browser tests run in CI against fixture articles in
`scripts/blog/fixtures/content`, built only inside the CI job. Without
articles they skip, so they never depend on real articles.

## Guarantees

- `/blog` and `/de/blog` exist only when that language has a published article,
  so an empty blog is never served or indexed. The footer links to the English
  blog once it exists.
- Nothing generated from articles is committed: the blog output, `sitemap.xml`
  and `llms.txt` are built by `bun run build` (and before `dev`, `lint` and
  `test`) from `CLEMII_BLOG_CONTENT_DIR`, by default `content/blog`.
- Production builds the blog from the clemii CMS (Dockerfile target
  `runtime-cms`): `scripts/blog/pull-cms.ts` writes the published posts and
  their hash-verified images in the same layout as `content/blog`, and the
  unchanged generator builds them. Any CMS error fails the build, so a partial
  blog never ships (`scripts/blog/pull-cms.test.ts`). It also writes
  `links.json`: former addresses of articles, which redirect (301) and which
  links lead to directly, and addresses of articles taken off the site, whose
  links show as plain text (BLOG-019), so unpublishing or moving a linked post
  in the CMS never breaks the build. The site serves the CMS
  revision it was built from at `/blog/revision.txt`, never cached, so the CMS
  knows when a change is live.
- All missing article images and social previews are prepared before metadata,
  routes or feeds change. A failed conversion or browser launch preserves the
  previous output, covered by `scripts/blog/generate-blog.test.ts`.
  `scripts/blog/build-blog.test.ts` covers validation: strict front matter
  fields and lengths, one H1 and ordered headings, the FAQ section per language,
  em dashes and banned phrases, raw HTML, unsafe link schemes, dead or
  cross-language internal links, duplicate keywords per language, drafts and
  charts that break the chart contract (`packages/article/src/chart.test.ts`
  covers each rule and the canonical JSON spelling).
