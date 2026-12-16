# Blog content

Published articles live in the clemii CMS (`webapp/apps/cms`), not in this
repository. Production builds the blog from the CMS at deploy time. This
directory only holds articles for local previews; Git ignores everything in it
except this file, so a draft never lands in the public repository.

English and German articles are separate programs with their own keywords; do
not translate articles.

## Write

Use the hush-seo skill (research with treg, outline, article). It writes
`<lang>/<slug>.md` with `draft: true`. The article contract (front matter
fields, headings, FAQ section, links, wording) lives in `@clemii/article`; the
CMS and this build apply the same rules.

- **Author:** `author:` is an id from `@clemii/article/authors` (for example
  `clemens-kressmann`). Name, bio and profile links live only there; bylines,
  feeds, the author page and the structured data are derived from it.
- **Images:** put screenshots in `<lang>/media/<slug>/` and reference them in a
  paragraph of their own: `![Alt text](media/<slug>/name.png "Optional caption")`.
  Alt text (10 to 160 characters) is required; images should be at least 680px
  wide. Crop away anything personal, such as account names in sidebars.

## Preview locally

Put the article in `<lang>/` here, set `draft: false`, then:

```sh
bun run dev                          # or: bun run build && bun run serve:e2e
```

`bun run blog:generate` validates the articles and rebuilds the blog output;
`dev`, `build`, `lint` and `test` run it first.

To see the live blog instead, with every published article and its images:

```sh
hush-cms auth login                  # once; the token stays in the Keychain
bun run blog:pull                    # the published posts into content/cms/
bun run dev:cms                      # dev, built from content/cms/
```

`content/cms/` is ignored by Git and replaced on every pull; your drafts here
are left alone.

## Publish

1. The author fact-checks the article, including title, description and alt text.
2. Push it to the CMS as a draft: `hush-cms posts push <lang>/<slug>.md`
   (`apps/cms-cli`) uploads the file and its `media/<slug>/` images. The owner
   approves it in the admin, which publishes or schedules it.
3. The CMS deploys the website on its own within minutes and tells search
   engines through IndexNow.
