// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Posts that other posts link to (docs/user-journeys/cms.md, CMS-API-026 to
// CMS-API-028): taking one off the site or moving it names the posts linking to
// it first; once the owner confirms, the website build still passes, with the
// links shown as plain text or led to the new address, and the old address
// redirects there (301). A draft still linked to is not deleted.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { parseArticle, renderArticle } from "@clemii/article";
import { linkableSitePaths } from "@clemii/article/taxonomy";
import { sql } from "drizzle-orm";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import type { Database } from "../src/db/client";
import { createDraft, publishDuePosts, publishPost, schedulePost } from "../src/posts/service";
import { exportSite, type SiteExport } from "../src/site/export";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

/** What the website build does with the export (apps/web scripts/blog/build-blog.ts): every article must render without problems. */
async function buildProblems(site: SiteExport) {
  const articles = site.files.map((file) => parseArticle(file.markdown).article!);
  const knownPaths = new Set<string>(linkableSitePaths);
  for (const { front } of articles) {
    knownPaths.add(`${front.lang === "de" ? "/de" : ""}/blog/${front.slug}`);
    knownPaths.add(front.lang === "de" ? "/de/blog" : "/blog");
    knownPaths.add(front.lang === "de" ? `/de/autoren/${front.author}` : `/authors/${front.author}`);
  }
  const context = { knownPaths, movedPaths: new Map(site.redirects.map(({ from, to }) => [from, to])), unlinkedPaths: new Set(site.unlinked), loadImage: async () => undefined };
  const rendered = await Promise.all(articles.map(async (article) => ({ slug: article.front.slug, ...(await renderArticle(article, context)) })));
  return { problems: rendered.flatMap((item) => item.problems.map((problem) => `${item.slug}: ${problem}`)), html: new Map(rendered.map((item) => [item.slug, item.post.html])) };
}

describe.skipIf(!serverUrl)("Posts other posts link to", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: Database;
  let cms: { db: Database; media: LocalObjectStore };
  let app: ReturnType<typeof createApp>;
  let owner = "";
  let agent = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
    cms = { db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "clemii-cms-addresses-"))) };
    app = createApp(cms);
    owner = await ownerSession(db);
    agent = await createToken(db, { name: "hush-seo", scopes: ["posts:read", "posts:write"] }, systemActor("test"));
  });
  afterAll(async () => { await database?.drop(); });

  const call = async (method: string, path: string, credential = owner, body?: unknown) => {
    const response = await app.request(path, {
      method, headers: { ...credentials(credential), ...(body ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  const withLinks = (markdown: string, links: string[]) =>
    markdown.replace("## How does it work?", `${links.map((link) => `See [the ${link} guide](/blog/${link}).\n\n`).join("")}## How does it work?`);
  const draftOf = (slug: string, links: string[] = []) => {
    const base = validPost({ slug, keyword: slug.replaceAll("-", " ") });
    return createDraft(db, { ...base, markdown: withLinks(base.markdown, links) }, systemActor("test"));
  };
  const live = async (slug: string, links: string[] = []) => publishPost(cms, (await draftOf(slug, links)).id, systemActor("test"));

  test("CMS-API-026 unpublishing a post that live posts link to names them first; confirmed, the site still builds and shows those links as plain text", async () => {
    const target = await live("unpublish-target");
    await live("unpublish-linking", ["unpublish-target"]);
    const scheduled = await draftOf("unpublish-scheduled", ["unpublish-target"]);
    await schedulePost(cms, scheduled.id, new Date(Date.now() + 3600_000), systemActor("test"));

    const refused = await call("POST", `/v1/posts/${target.id}/unpublish`);
    expect([refused.status, refused.body.error.code]).toEqual([409, "linked_from"]);
    expect(refused.body.error.problems).toEqual([expect.stringMatching(/^en\/unpublish-linking \(published\): /), expect.stringMatching(/^en\/unpublish-scheduled \(scheduled\): /)]);
    expect((await call("GET", `/v1/posts/${target.id}`)).body.status).toBe("published");

    // Before this change the export left a link the website build refuses, so every later deploy failed.
    const forced = await call("POST", `/v1/posts/${target.id}/unpublish?force=true`);
    expect([forced.status, forced.body.status]).toEqual([200, "draft"]);
    const site = await exportSite(db);
    expect(site.unlinked).toEqual(["/blog/unpublish-target"]);
    const build = await buildProblems(site);
    expect(build.problems).toEqual([]);
    expect(build.html.get("unpublish-linking")).toContain("See the unpublish-target guide.");
    expect(build.html.get("unpublish-linking")).not.toContain('href="/blog/unpublish-target"');

    // Back on the site, the link is a link again.
    await publishPost(cms, target.id, systemActor("test"));
    const again = await exportSite(db);
    expect(again.unlinked).toEqual([]);
    expect((await buildProblems(again)).html.get("unpublish-linking")).toContain('href="/blog/unpublish-target"');
    // Deleting it while a post still links to it is refused: its address would vanish from the plain-text list and break the build.
    expect((await call("POST", `/v1/posts/${target.id}/unpublish?force=true`)).status).toBe(200);
    const kept = await call("DELETE", `/v1/posts/${target.id}`);
    expect([kept.status, kept.body.error.code, kept.body.error.problems]).toEqual([409, "linked_from", [expect.stringMatching(/^en\/unpublish-linking \(published\): /), expect.stringMatching(/^en\/unpublish-scheduled \(scheduled\): /)]]);
    // Once the links are gone, it deletes, and the site still builds.
    const linkingPost = (await call("GET", "/v1/posts?status=published")).body.posts.find((item: { slug: string }) => item.slug === "unpublish-linking");
    expect((await call("PATCH", `/v1/posts/${linkingPost.id}`, owner, { markdown: linkingPost.markdown.replace("See [the unpublish-target guide](/blog/unpublish-target).\n\n", "") })).status).toBe(200);
    await call("POST", `/v1/posts/${scheduled.id}/unpublish`);
    expect((await app.request(`/v1/posts/${scheduled.id}`, { method: "DELETE", headers: credentials(owner) })).status).toBe(204);
    expect((await app.request(`/v1/posts/${target.id}`, { method: "DELETE", headers: credentials(owner) })).status).toBe(204);
    expect((await buildProblems(await exportSite(db))).problems).toEqual([]);
    // A post nothing links to unpublishes without a question.
    const alone = await live("unpublish-alone");
    expect((await call("POST", `/v1/posts/${alone.id}/unpublish`)).status).toBe(200);
  });

  test("CMS-API-027 changing the address of a linked live post names the linking posts first; confirmed, the old address redirects to the new one and links lead there", async () => {
    const target = await live("old-address");
    const linking = await live("links-to-old", ["old-address"]);
    const refused = await call("PATCH", `/v1/posts/${target.id}`, owner, { slug: "new-address" });
    expect([refused.status, refused.body.error.code, refused.body.error.problems]).toEqual([409, "linked_from", [expect.stringMatching(/^en\/links-to-old \(published\): /)]]);

    expect((await call("PATCH", `/v1/posts/${target.id}?force=true`, owner, { slug: "new-address" })).body.slug).toBe("new-address");
    let site = await exportSite(db);
    expect(site.redirects).toEqual([{ from: "/blog/old-address", to: "/blog/new-address" }]);
    let build = await buildProblems(site);
    expect(build.problems).toEqual([]);
    expect(build.html.get("links-to-old")).toContain('href="/blog/new-address"');

    // Moved again: every former address leads straight to the current one, never through another.
    expect((await call("PATCH", `/v1/posts/${target.id}?force=true`, owner, { slug: "newest-address" })).status).toBe(200);
    site = await exportSite(db);
    expect(site.redirects).toEqual([{ from: "/blog/new-address", to: "/blog/newest-address" }, { from: "/blog/old-address", to: "/blog/newest-address" }]);
    build = await buildProblems(site);
    expect(build.problems).toEqual([]);

    // The linking post keeps working in the CMS too: it is edited, and an agent's update to it is accepted.
    expect((await call("PATCH", `/v1/posts/${linking.id}`, owner, { imageAlt: "A Mac, described again." })).status).toBe(200);
    const proposed = await call("PUT", `/v1/posts/${linking.id}/proposal`, agent, { fields: { title: `${linking.title} now` }, note: "A better title." });
    expect(proposed.status).toBe(200);
    expect((await call("POST", `/v1/posts/${linking.id}/proposal/apply`, owner, { contentHash: proposed.body.proposal.contentHash })).status).toBe(200);
    // A scheduled post linking to the old address goes live when due.
    const due = await draftOf("due-to-old", ["old-address"]);
    await schedulePost(cms, due.id, new Date(Date.now() + 3600_000), systemActor("test"));
    await db.execute(sql`update posts set published_at = now() - interval '1 second' where id = ${due.id}`);
    expect((await publishDuePosts(db)).published.map((post) => post.slug)).toEqual(["due-to-old"]);

    // Unpublished, its old addresses stop redirecting, and links to them show as plain text.
    expect((await call("POST", `/v1/posts/${target.id}/unpublish?force=true`)).status).toBe(200);
    site = await exportSite(db);
    expect(site.redirects).toEqual([]);
    expect(site.unlinked).toEqual(["/blog/old-address"]);
    expect((await buildProblems(site)).problems).toEqual([]);
    await publishPost(cms, target.id, systemActor("test"));
    expect((await exportSite(db)).redirects).toHaveLength(2);
  });

  test("CMS-API-028 a former address stays its post's: no other post takes it, a new post's numbered slug skips it, and the post may move back", async () => {
    const post = await live("first-name");
    expect((await call("PATCH", `/v1/posts/${post.id}`, owner, { slug: "second-name" })).status).toBe(200);
    const other = await draftOf("someone-else");
    const taken = await call("PATCH", `/v1/posts/${other.id}`, owner, { slug: "first-name" });
    expect([taken.status, taken.body.error.code]).toEqual([409, "slug_taken"]);
    expect((await call("POST", "/v1/posts", agent, { ...validPost({ slug: "first-name", keyword: "first name again" }) })).body.error.code).toBe("slug_taken");
    // A draft named after its heading "First name" takes the next free number instead.
    const { slug: _slug, ...unnamed } = validPost({ keyword: "first name numbered" });
    const named = await call("POST", "/v1/posts", agent, { ...unnamed, markdown: unnamed.markdown.replace(/^# .+$/m, "# First name") });
    expect([named.status, named.body.slug]).toEqual([201, "first-name-2"]);

    // Back at its first address: that one is live again, and the second redirects to it.
    expect((await call("PATCH", `/v1/posts/${post.id}`, owner, { slug: "first-name" })).status).toBe(200);
    expect((await exportSite(db)).redirects.filter((redirect) => redirect.to === "/blog/first-name")).toEqual([{ from: "/blog/second-name", to: "/blog/first-name" }]);
  });
});
