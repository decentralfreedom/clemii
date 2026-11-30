// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Articles that link to each other before they are live (docs/user-journeys/cms.md,
// CMS-API-017 to CMS-API-019): a series written as drafts previews and is approved
// as a set, and each one goes live only once the posts it links to are live.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import type { Database } from "../src/db/client";
import { publishDuePosts } from "../src/posts/service";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("Posts linking to posts that are not live yet", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: Database;
  let app: ReturnType<typeof createApp>;
  let owner = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
    app = createApp({ db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "hush-cms-media-"))) });
    owner = await ownerSession(db);
  });
  afterAll(async () => { await database?.drop(); });

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(path, {
      method, headers: { ...credentials(owner), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  /** A valid draft whose body links to the given articles. */
  const draft = async (slug: string, links: string[] = []) => {
    const base = validPost();
    const markdown = base.markdown.replace("## How does it work?", `${links.map((link) => `See [${link}](/blog/${link}).\n\n`).join("")}## How does it work?`);
    const { status, body } = await call("POST", "/v1/posts", { ...base, slug, keyword: `${slug} keyword`, markdown });
    expect(status).toBe(201);
    return body as { id: string; contentHash: string };
  };
  const hour = 3_600_000;
  const inHours = (hours: number) => new Date(Date.now() + hours * hour).toISOString();

  test("CMS-API-017 a draft linking to another draft previews in full, names the link as pending and can be approved", async () => {
    const start = await draft("getting-started");
    const next = await draft("live-write", ["getting-started"]);
    const preview = await call("POST", `/v1/posts/${next.id}/preview`, {});
    expect(preview.status).toBe(200);
    expect(preview.body.problems).toEqual([]);
    expect(preview.body.pending).toEqual([{
      link: "/blog/getting-started", slug: "getting-started", status: "draft", publishedAt: null,
      message: "links to getting-started, which is not live yet (a draft)",
    }]);
    expect(preview.body.rendition.html).toContain('href="/blog/getting-started"');
    expect((await call("POST", `/v1/posts/${next.id}/approve`, { contentHash: next.contentHash })).status).toBe(200);

    // Once the linked post is scheduled, the pending link says when it goes live.
    const at = inHours(2);
    expect((await call("POST", `/v1/posts/${start.id}/schedule`, { publishedAt: at })).status).toBe(200);
    const scheduled = await call("POST", `/v1/posts/${next.id}/preview`, {});
    expect(scheduled.body.pending).toEqual([expect.objectContaining({ status: "scheduled", publishedAt: at })]);
    expect(scheduled.body.pending[0].message).toBe(`links to getting-started, which goes live at ${at}`);
  });

  test("CMS-API-017 the preview renders an article even when it breaks the contract, and a link to no post stays a problem", async () => {
    const post = await draft("broken-but-shown", ["no-such-post"]);
    const preview = await call("POST", `/v1/posts/${post.id}/preview`, { title: "Too short", markdown: "# Only a heading\n\nA link to [nothing](/blog/no-such-post)." });
    expect(preview.status).toBe(200);
    expect(preview.body.problems).toContain("internal link /blog/no-such-post does not resolve to a published page");
    expect(preview.body.problems.some((problem: string) => problem.startsWith("front matter title"))).toBe(true);
    expect(preview.body.pending).toEqual([]);
    expect(preview.body.rendition.html).toContain("A link to");
  });

  test("CMS-API-018 a post goes live only when the posts it links to are live by then", async () => {
    const first = await draft("series-one");
    const second = await draft("series-two", ["series-one"]);

    const now = await call("POST", `/v1/posts/${second.id}/publish`);
    expect(now.status).toBe(422);
    expect(now.body.error.problems).toEqual(["internal link /blog/series-one points to series-one, which is not live yet (a draft); publish or schedule it first"]);
    const tooEarly = await call("POST", `/v1/posts/${second.id}/schedule`, { publishedAt: inHours(1) });
    expect(tooEarly.status).toBe(422);

    const firstAt = inHours(2);
    expect((await call("POST", `/v1/posts/${first.id}/schedule`, { publishedAt: firstAt })).status).toBe(200);
    const before = await call("POST", `/v1/posts/${second.id}/schedule`, { publishedAt: inHours(1) });
    expect(before.status).toBe(422);
    expect(before.body.error.problems).toEqual([`internal link /blog/series-one points to series-one, which goes live at ${firstAt}, after this post`]);
    expect((await call("POST", `/v1/posts/${second.id}/publish`)).status).toBe(422);
    expect((await call("POST", `/v1/posts/${second.id}/schedule`, { publishedAt: firstAt })).status).toBe(200);

    // Both due in the same run: they go live together.
    await db.execute(sql`update posts set published_at = now() - interval '1 second' where id in (${first.id}, ${second.id})`);
    expect((await publishDuePosts(db)).published.map((post) => post.slug).sort()).toEqual(["series-one", "series-two"]);
  });

  test("CMS-API-019 the scheduler holds a due post whose linked post is no longer going live, until it is", async () => {
    const first = await draft("held-one");
    const second = await draft("held-two", ["held-one"]);
    expect((await call("POST", `/v1/posts/${first.id}/schedule`, { publishedAt: inHours(1) })).status).toBe(200);
    expect((await call("POST", `/v1/posts/${second.id}/schedule`, { publishedAt: inHours(2) })).status).toBe(200);
    // The owner takes the first post back to draft after the second was scheduled.
    expect((await call("POST", `/v1/posts/${first.id}/unpublish`)).status).toBe(200);
    await db.execute(sql`update posts set published_at = now() - interval '1 second' where id = ${second.id}`);

    expect((await publishDuePosts(db))).toMatchObject({ published: [], held: [{ slug: "held-two", links: ["/blog/held-one"] }] });
    expect((await call("GET", `/v1/posts/${second.id}`)).body.status).toBe("scheduled");
    const preview = await call("POST", `/v1/posts/${second.id}/preview`, {});
    expect(preview.body.pending.map((link: { slug: string }) => link.slug)).toEqual(["held-one"]);

    // Once the linked post is live, the held post follows on the next run.
    expect((await call("POST", `/v1/posts/${first.id}/publish`)).status).toBe(200);
    expect((await publishDuePosts(db)).published.map((post) => post.slug)).toEqual(["held-two"]);
  });
});
