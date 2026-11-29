// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-API-015 and 016: proposed updates (PRD: proposed updates). An agent
// never changes a live post; it proposes an update, which only the owner
// applies, as reviewed, in the admin.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import { auditLog } from "../src/db/schema";
import { createDraft, publishPost } from "../src/posts/service";
import { exportSite } from "../src/site/export";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("CMS proposed updates", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let cms: { db: Awaited<ReturnType<typeof createTestDatabase>>["db"]; media: LocalObjectStore };
  let app: ReturnType<typeof createApp>;
  let agent = "";
  let otherAgent = "";
  let owner = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    cms = { db: database.db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "clemii-cms-proposals-"))) };
    app = createApp(cms);
    // Even with every scope, a token is an agent.
    agent = await createToken(database.db, { name: "hush-seo", scopes: ["posts:read", "posts:write", "posts:publish"] }, systemActor("test"));
    otherAgent = await createToken(database.db, { name: "other-agent", scopes: ["posts:read", "posts:write"] }, systemActor("test"));
    owner = await ownerSession(database.db);
  });
  afterAll(async () => { await database.drop(); });

  const call = async (method: string, path: string, credential: string, body?: unknown) => {
    const response = await app.request(path, {
      method, headers: { ...credentials(credential), ...(body ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  const live = async (slug: string) => {
    const draft = await createDraft(cms.db, validPost({ slug, keyword: slug.replaceAll("-", " ") }), systemActor("test"));
    return publishPost(cms, draft.id, systemActor("test"), { publishedAt: new Date("2026-11-13T00:00:00Z"), updatedAt: new Date("2026-11-13T00:00:00Z") });
  };
  const renamed = (markdown: string) => markdown.replace("The speech model runs on your Mac.", "The speech model runs on your Mac, which clemii now names.");

  test("CMS-API-015 an agent proposes an update to a live post, and only the owner's yes puts it live, with its update date", async () => {
    const post = await live("proposed-update");
    // A token still cannot change the live post itself.
    expect((await call("PATCH", `/v1/posts/${post.id}`, agent, { title: post.title + " now" })).body.error.code).toBe("live_post");

    const proposed = await call("PUT", `/v1/posts/${post.id}/proposal`, agent, {
      fields: { markdown: renamed(post.markdown), imageAlt: "A Mac with the clemii dictation waveform." }, note: "Rename hush to clemii.",
    });
    expect(proposed).toMatchObject({ status: 200, body: { status: "published", proposal: { note: "Rename hush to clemii.", proposedBy: "token:hush-seo", current: true } } });
    // Readers see nothing yet: the live post and its rendition are unchanged.
    expect(proposed.body.markdown).toBe(post.markdown);
    expect(proposed.body.rendition.html).not.toContain("which clemii now names");
    const { body: proposal } = await call("GET", `/v1/posts/${post.id}/proposal`, owner);
    expect(proposal).toMatchObject({ fields: { imageAlt: "A Mac with the clemii dictation waveform." }, contentHash: proposed.body.proposal.contentHash });

    // The owner applies it as reviewed: the live post takes the fields and today's update date.
    const applied = await call("POST", `/v1/posts/${post.id}/proposal/apply`, owner, { contentHash: proposal.contentHash });
    expect(applied).toMatchObject({ status: 200, body: { status: "published", proposal: null, imageAlt: "A Mac with the clemii dictation waveform." } });
    expect(applied.body.rendition.html).toContain("which clemii now names");
    expect(applied.body.publishedAt).toBe("2026-11-13T00:00:00.000Z");
    expect(new Date(applied.body.updatedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    // The website shows both dates: the export carries the new update day.
    const exported = await exportSite(cms.db);
    const file = exported.files.find((entry) => entry.path === "en/proposed-update.md")!;
    expect(file.markdown).toContain("published: \"2026-11-13\"");
    expect(file.markdown).toContain(`updated: "${new Date().toISOString().slice(0, 10)}"`);
    const actions = (await database.db.select().from(auditLog)).filter((entry) => entry.postId === post.id).map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(["post.update_proposed", "post.update_applied"]));
  });

  test("CMS-API-016 a proposed update is applied only by the owner, as reviewed, over the live post it was made from", async () => {
    const post = await live("guarded-update");
    const propose = (fields: Record<string, unknown>, credential = agent) => call("PUT", `/v1/posts/${post.id}/proposal`, credential, { fields, note: "Fix a sentence." });

    // What an agent may not propose: another address, an image the post lacks, an invalid post, nothing new.
    expect((await propose({ slug: "elsewhere" })).body.error.code).toBe("address_change");
    expect((await propose({ markdown: post.markdown.replace("## How does it work?", "![New](media/guarded-update/new.png \"x\")\n\n## How does it work?") })).body.error.code).toBe("contract_failed");
    expect((await propose({ title: "Too short" })).body.error.code).toBe("contract_failed");
    expect((await propose({})).body.error.code).toBe("no_change");

    const first = await propose({ markdown: renamed(post.markdown) });
    const reviewedHash = first.body.proposal.contentHash;
    // No token applies, not even one with every scope.
    expect((await call("POST", `/v1/posts/${post.id}/proposal/apply`, agent, { contentHash: reviewedHash })).status).toBe(403);
    // A newer proposal replaces the reviewed one, so the review lapses.
    await propose({ markdown: renamed(post.markdown).replace("names.", "names, from today.") });
    expect((await call("POST", `/v1/posts/${post.id}/proposal/apply`, owner, { contentHash: reviewedHash })).body.error.code).toBe("changed_since_review");

    // The owner edits the live post meanwhile: the proposal no longer applies over it.
    const { body: current } = await call("GET", `/v1/posts/${post.id}/proposal`, owner);
    await call("PATCH", `/v1/posts/${post.id}`, owner, { imageAlt: "A Mac, edited by its owner." });
    const { body: stale } = await call("GET", `/v1/posts/${post.id}`, owner);
    expect(stale.proposal.current).toBe(false);
    const overwrite = await call("POST", `/v1/posts/${post.id}/proposal/apply`, owner, { contentHash: current.contentHash });
    expect(overwrite.body.error.code).toBe("live_changed");
    expect((await call("GET", `/v1/posts/${post.id}`, owner)).body.imageAlt).toBe("A Mac, edited by its owner.");

    // Only the owner or the agent that proposed it discards it; unpublishing drops it too.
    expect((await call("DELETE", `/v1/posts/${post.id}/proposal`, otherAgent)).status).toBe(403);
    expect((await call("DELETE", `/v1/posts/${post.id}/proposal`, agent)).body.proposal).toBeNull();
    await propose({ markdown: renamed(post.markdown) });
    await call("POST", `/v1/posts/${post.id}/unpublish`, owner);
    expect((await call("GET", `/v1/posts/${post.id}`, owner)).body.proposal).toBeNull();
    // A draft is changed directly, never by proposal.
    expect((await propose({ markdown: renamed(post.markdown) })).body.error.code).toBe("not_live");
  });
});
