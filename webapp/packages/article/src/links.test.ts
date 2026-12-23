// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Links to articles that moved or were taken off the site (ArticleContext
// movedPaths and unlinkedPaths): the site follows a moved article to its
// current address and never links to a missing one.
import { describe, expect, test } from "bun:test";
import { renderArticle, type FrontMatter } from "./article.ts";

const front: FrontMatter = {
  title: "Dictate on a Mac without the cloud: a step-by-step guide", description: "x".repeat(150), slug: "links", lang: "en",
  keyword: "links", secondaryKeywords: [], type: "how-to", cluster: "speech-models", author: "clemens-kressmann",
  published: "2026-12-01", updated: "2026-12-01", imageAlt: "Links in an article", schema: ["BlogPosting"], draft: false,
};
const render = (paragraph: string, context: { moved?: Record<string, string>; unlinked?: string[] } = {}) => renderArticle(
  { front, body: `# Links\n\n${paragraph}\n\n## Frequently asked questions\n\nNone.\n` },
  {
    knownPaths: new Set(["/blog/live", "/blog/renamed"]),
    movedPaths: new Map(Object.entries(context.moved ?? {})),
    unlinkedPaths: new Set(context.unlinked ?? []),
    loadImage: async () => undefined,
  },
);

describe("links to moved and removed articles", () => {
  test("a link to a former address renders to the current one, keeping its fragment", async () => {
    const { post, problems } = await render("Read [the guide](/blog/old-name#setup) and [the list](/blog/old-name/).", { moved: { "/blog/old-name": "/blog/renamed" } });
    expect(problems).toEqual([]);
    expect(post.html).toContain('href="/blog/renamed#setup"');
    expect(post.html).toContain('href="/blog/renamed"');
    expect(post.html).not.toContain("old-name");
  });

  test("a link to an article taken off the site keeps its words without a link; other unknown paths stay problems", async () => {
    const { post, problems } = await render("Read [**the old guide**](/blog/gone) and [this](/blog/live).", { unlinked: ["/blog/gone"] });
    expect(problems).toEqual([]);
    expect(post.html).toContain("Read <strong>the old guide</strong> and");
    expect(post.html).not.toContain("/blog/gone");
    expect(post.html).toContain('href="/blog/live"');
    expect((await render("Read [this](/blog/typo).", { unlinked: ["/blog/gone"] })).problems).toEqual(["internal link /blog/typo does not resolve to a published page"]);
  });

  test("a live address wins over a former one", async () => {
    const { post } = await render("Read [this](/blog/live).", { moved: { "/blog/live": "/blog/renamed" }, unlinked: ["/blog/live"] });
    expect(post.html).toContain('href="/blog/live"');
  });
});
