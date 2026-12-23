// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-API-015, 016, 024 and 025: proposed updates (PRD: proposed updates). An
// agent never changes a live post; it proposes an update, which only the owner
// applies, as reviewed, in the admin. One linking to posts that go live later
// is approved and waits for them, and the scheduler applies it once they are.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import { sql } from "drizzle-orm";
import { auditLog, siteState } from "../src/db/schema";
import { applyWaitingProposals, createDraft, publishDuePosts, publishPost, schedulePost, setGoLivePlan } from "../src/posts/service";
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

  const withLinks = (markdown: string, links: string[]) =>
    markdown.replace("## How does it work?", `${links.map((link) => `See [${link}](/blog/${link}).\n\n`).join("")}## How does it work?`);
  const draftOf = (slug: string) => createDraft(cms.db, validPost({ slug, keyword: slug.replaceAll("-", " ") }), systemActor("test"));
  const scheduled = async (slug: string, at: Date) => schedulePost(cms, (await draftOf(slug)).id, at, systemActor("test"));
  const due = (id: string) => cms.db.execute(sql`update posts set published_at = now() - interval '1 second' where id = ${id}`);
  const revision = async () => (await cms.db.select({ revision: siteState.revision }).from(siteState))[0]?.revision ?? 0;
  const proposeLinks = (id: string, markdown: string, links: string[]) =>
    call("PUT", `/v1/posts/${id}/proposal`, agent, { fields: { markdown: withLinks(markdown, links) }, note: "Link the new articles." });
  const apply = (id: string, contentHash: string) => call("POST", `/v1/posts/${id}/proposal/apply`, owner, { contentHash });

  test("CMS-API-024 an update linking to posts that go live later is approved at once, waits for them, and the scheduler applies it once they are live", async () => {
    const post = await live("waiting-pillar");
    const at = new Date(Date.now() + 3 * 3600_000);
    const target = await scheduled("waiting-scheduled", at);
    const planned = await draftOf("waiting-planned");
    await setGoLivePlan(cms.db, planned.id, null, systemActor("test"));
    await draftOf("waiting-plain");

    // A draft without a plan has nothing to wait for: the link stays a problem.
    const plain = await proposeLinks(post.id, post.markdown, ["waiting-plain"]);
    expect([plain.status, plain.body.error.problems]).toEqual([422, ["internal link /blog/waiting-plain points to waiting-plain, which is not live yet (a draft); publish or schedule it first"]]);

    // A scheduled post and a draft with a plan are fine: the proposal names what it waits for.
    const proposed = await proposeLinks(post.id, post.markdown, ["waiting-scheduled", "waiting-planned"]);
    expect(proposed.status).toBe(200);
    expect(proposed.body.proposal.waits).toEqual([
      { slug: "waiting-planned", at: null, message: "waits for waiting-planned, which goes live once the owner approves it" },
      { slug: "waiting-scheduled", at: at.toISOString(), message: `waits for waiting-scheduled, goes live ${at.toISOString().slice(0, 16).replace("T", " ")} UTC` },
    ]);
    expect(proposed.body.proposal.approval).toBeNull();

    // The owner says yes: the update is approved and waits; readers still see the post as it is.
    const before = await revision();
    const approved = await apply(post.id, proposed.body.proposal.contentHash);
    expect(approved).toMatchObject({ status: 200, body: { markdown: post.markdown, proposal: { approval: { approvedBy: expect.stringMatching(/^github:/), refusal: null } } } });
    expect(approved.body.proposal.waits.map((wait: { slug: string }) => wait.slug)).toEqual(["waiting-planned", "waiting-scheduled"]);
    expect(await revision()).toBe(before);
    const actions = (await cms.db.select().from(auditLog)).filter((entry) => entry.postId === post.id).map((entry) => entry.action);
    expect(actions).toContain("post.update_approved");
    expect(actions).not.toContain("post.update_applied");

    // The scheduler leaves it waiting while any linked post is not live.
    expect(await applyWaitingProposals(cms)).toMatchObject({ applied: [], failed: [], held: [], waiting: [{ slug: "waiting-pillar" }] });
    await publishPost(cms, planned.id, systemActor("test"));
    expect((await applyWaitingProposals(cms)).waiting).toEqual([expect.objectContaining({ slug: "waiting-pillar", waits: [{ slug: "waiting-scheduled", at }] })]);
    expect((await call("GET", `/v1/posts/${post.id}`, owner)).body.proposal.waits.map((wait: { slug: string }) => wait.slug)).toEqual(["waiting-scheduled"]);

    // Once the last one goes live, the next round applies it, as the scheduler.
    await due(target.id);
    expect((await publishDuePosts(cms.db)).published.map((item) => item.slug)).toEqual(["waiting-scheduled"]);
    const { applied } = await applyWaitingProposals(cms);
    expect(applied.map((item) => item.slug)).toEqual(["waiting-pillar"]);
    const after = (await call("GET", `/v1/posts/${post.id}`, owner)).body;
    expect(after.proposal).toBeNull();
    expect(after.rendition.html).toContain('href="/blog/waiting-scheduled"');
    expect(after.lastEditedBy).toBe("scheduler");
  });

  test("CMS-API-025 a waiting update never goes live with a link to a page that is not live; a newer proposal ends its approval", async () => {
    const post = await live("held-pillar");
    const target = await scheduled("held-target", new Date(Date.now() + 3600_000));
    const proposed = await proposeLinks(post.id, post.markdown, ["held-target"]);
    await apply(post.id, proposed.body.proposal.contentHash);

    // The owner takes the linked post back to a draft: the update fails, is not applied and says why.
    expect((await call("POST", `/v1/posts/${target.id}/unpublish`, owner)).status).toBe(200);
    const before = await revision();
    const reason = "internal link /blog/held-target points to held-target, which is not live yet (a draft); publish or schedule it first";
    expect(await applyWaitingProposals(cms)).toMatchObject({ applied: [], failed: [], refused: [{ slug: "held-pillar", code: "contract_failed", first: true }] });
    // Tried again for the grace (a moved post comes back); once that is over, it fails.
    await cms.db.execute(sql`update post_proposals set refused_at = refused_at - interval '31 minutes' where post_id = ${post.id}`);
    expect(await applyWaitingProposals(cms)).toMatchObject({ applied: [], failed: [{ slug: "held-pillar", code: "contract_failed", problems: [reason] }] });
    expect(await revision()).toBe(before);
    const held = (await call("GET", `/v1/posts/${post.id}`, owner)).body;
    expect(held.markdown).toBe(post.markdown);
    expect(held.proposal.approval.refusal).toMatchObject({ code: "contract_failed", problems: [reason] });

    // Scheduled again, it stays failed and is not tried; approved again, it waits, without the refusal.
    await schedulePost(cms, target.id, new Date(Date.now() + 3600_000), systemActor("test"));
    expect((await applyWaitingProposals(cms)).waiting.map((item) => item.slug)).toEqual([]);
    await apply(post.id, proposed.body.proposal.contentHash);
    expect((await applyWaitingProposals(cms)).waiting.map((item) => item.slug)).toEqual(["held-pillar"]);
    expect((await call("GET", `/v1/posts/${post.id}`, owner)).body.proposal.approval.refusal).toBeNull();

    // The same update pushed again keeps the approval; a newer proposal replaces it, and with it the approval.
    expect((await proposeLinks(post.id, post.markdown, ["held-target"])).body.proposal.approval).not.toBeNull();
    const newer = await proposeLinks(post.id, renamed(post.markdown), ["held-target"]);
    expect(newer.body.proposal.approval).toBeNull();
    await due(target.id);
    await publishDuePosts(cms.db);
    expect((await applyWaitingProposals(cms)).applied).toEqual([]);
    expect((await call("GET", `/v1/posts/${post.id}`, owner)).body.markdown).toBe(post.markdown);

    // Approved again, and the owner edits the live post meanwhile: the update is never applied over it.
    const target2 = await scheduled("held-later", new Date(Date.now() + 3600_000));
    const again = await proposeLinks(post.id, post.markdown, ["held-later"]);
    await apply(post.id, again.body.proposal.contentHash);
    await call("PATCH", `/v1/posts/${post.id}`, owner, { imageAlt: "A Mac, edited by its owner." });
    await due(target2.id);
    await publishDuePosts(cms.db);
    expect((await applyWaitingProposals(cms)).refused).toEqual([expect.objectContaining({ slug: "held-pillar", code: "live_changed" })]);
    expect((await call("GET", `/v1/posts/${post.id}`, owner)).body.rendition.html).not.toContain("/blog/held-later");
  });
});
