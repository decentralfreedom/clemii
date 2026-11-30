// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Go-live plans (docs/user-journeys/cms.md, CMS-API-020 to CMS-API-023): an agent
// attaches to its draft how it should go live, publish when approved or at a
// time, and the owner's approval carries it out. Without the owner's approval
// nothing goes live.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import type { Database } from "../src/db/client";
import { publishDuePosts } from "../src/posts/service";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("Go-live plans", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: Database;
  let app: ReturnType<typeof createApp>;
  let agent = "";
  let owner = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
    app = createApp({ db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "hush-cms-plan-"))) });
    // A writer without posts:publish: the owner's approval is what puts its drafts live.
    agent = await createToken(db, { name: "hush-seo", scopes: ["posts:read", "posts:write"] }, systemActor("test"));
    owner = await ownerSession(db);
  });
  afterAll(async () => { await database?.drop(); });

  const call = async (method: string, path: string, credential: string, body?: unknown) => {
    const response = await app.request(path, {
      method, headers: { ...credentials(credential), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  /** A valid draft the agent wrote, linking to the given articles. */
  const draft = async (slug: string, links: string[] = []) => {
    const base = validPost();
    const markdown = base.markdown.replace("## How does it work?", `${links.map((link) => `See [${link}](/blog/${link}).\n\n`).join("")}## How does it work?`);
    const { status, body } = await call("POST", "/v1/posts", agent, { ...base, slug, keyword: `${slug} keyword`, markdown });
    expect(status).toBe(201);
    return body as { id: string; contentHash: string };
  };
  const plan = (id: string, publishAt: string | null, credential = agent) => call("PUT", `/v1/posts/${id}/go-live-plan`, credential, { publishAt });
  const get = async (id: string) => (await call("GET", `/v1/posts/${id}`, owner)).body;
  /** The owner approves the post as it is now, carrying out the plan they saw, or only approving without one. */
  const approve = async (id: string, withPlan = true) => {
    const post = await get(id);
    return call("POST", `/v1/posts/${id}/approve`, owner, {
      contentHash: post.contentHash, ...(withPlan ? { goLivePlan: { publishAt: post.goLivePlan.publishAt } } : {}),
    });
  };
  /** The post's History, sorted: entries of one transaction share their time. */
  const actions = async (id: string) => ((await call("GET", `/v1/audit?postId=${id}&limit=100`, owner)).body.entries as Array<{ action: string; actor: string }>)
    .map((entry) => `${entry.action} ${entry.actor}`).sort();
  const hour = 3_600_000;
  const inHours = (hours: number) => new Date(Date.now() + hours * hour).toISOString();

  test("CMS-API-020 approving a draft without a plan records consent only; with a plan to publish when approved, it goes live at once", async () => {
    // Today's behaviour stays for a draft without a plan: approval alone publishes nothing.
    const bare = await draft("plan-none");
    expect((await get(bare.id)).goLivePlan).toBeNull();
    const consent = await approve(bare.id, false);
    expect([consent.status, consent.body.status, consent.body.approval.current]).toEqual([200, "draft", true]);

    const post = await draft("plan-now");
    const planned = await plan(post.id, null);
    expect(planned.status).toBe(200);
    expect(planned.body.goLivePlan).toMatchObject({ publishAt: null, setBy: "token:hush-seo", refusal: null });
    // A plan is no content: it leaves the content hash, and so any approval, as it was.
    expect(planned.body.contentHash).toBe(post.contentHash);
    // The plan alone publishes nothing: the token cannot publish, and nothing happened yet.
    expect((await get(post.id)).status).toBe("draft");

    const approved = await approve(post.id);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: "published", goLivePlan: null, approval: { approvedBy: "github:owner", current: true } });
    expect(approved.body.rendition).not.toBeNull();
    expect(await actions(post.id)).toEqual([
      "post.created token:hush-seo", "post.go_live_planned token:hush-seo", "post.approved github:owner", "post.published github:owner", "post.go_live_applied github:owner",
    ].sort());
  });

  test("CMS-API-021 a plan with a time schedules on approval, or publishes at once when the time has passed; the owner may approve without it", async () => {
    const later = await draft("plan-later");
    const at = inHours(5);
    expect((await plan(later.id, at)).body.goLivePlan.publishAt).toBe(at);
    const scheduled = await approve(later.id);
    expect([scheduled.status, scheduled.body.status, scheduled.body.publishedAt]).toEqual([200, "scheduled", at]);

    const passed = await draft("plan-passed");
    expect((await plan(passed.id, inHours(1))).status).toBe(200);
    await db.execute(sql`update post_go_live_plans set publish_at = now() - interval '1 minute' where post_id = ${passed.id}`);
    expect((await approve(passed.id)).body.status).toBe("published");

    // Approving without the plan only approves; the plan stays attached.
    const kept = await draft("plan-kept");
    await plan(kept.id, inHours(3));
    const only = await approve(kept.id, false);
    expect([only.body.status, only.body.approval.current, Boolean(only.body.goLivePlan)]).toEqual(["draft", true, true]);
  });

  test("CMS-API-022 the owner approves the plan they saw; plans belong to drafts, in the future; editing lapses the approval and keeps the plan", async () => {
    const post = await draft("plan-rules");
    expect((await plan(post.id, "2020-01-01T08:00:00.000Z")).body.error.code).toBe("not_in_future");
    await plan(post.id, inHours(4));
    const seen = await get(post.id);
    // The agent changes the plan while the owner looks at the old one: nothing is approved unseen.
    await plan(post.id, null);
    const stale = await call("POST", `/v1/posts/${post.id}/approve`, owner, { contentHash: seen.contentHash, goLivePlan: { publishAt: seen.goLivePlan.publishAt } });
    expect([stale.status, stale.body.error.code]).toEqual([409, "plan_changed"]);
    expect((await get(post.id)).approval).toBeNull();
    // A plan that was cleared meanwhile is a change, too.
    expect((await call("DELETE", `/v1/posts/${post.id}/go-live-plan`, agent)).body.goLivePlan).toBeNull();
    expect((await call("POST", `/v1/posts/${post.id}/approve`, owner, { contentHash: seen.contentHash, goLivePlan: { publishAt: null } })).body.error.code).toBe("plan_changed");

    // The owner sets the plan themselves, then approves it. Editing afterwards lapses the approval and keeps the plan.
    const own = await plan(post.id, inHours(6), owner);
    expect(own.body.goLivePlan.setBy).toBe("github:owner");
    await approve(post.id, false);
    const edited = await call("PATCH", `/v1/posts/${post.id}`, agent, { imageAlt: "A Mac with the dictation settings, changed." });
    expect([edited.body.approval.current, edited.body.goLivePlan.publishAt]).toEqual([false, own.body.goLivePlan.publishAt]);

    // Only the owner approves, also with a plan; a live post takes no plan.
    expect((await call("POST", `/v1/posts/${post.id}/approve`, agent, { contentHash: edited.body.contentHash })).status).toBe(403);
    expect((await approve(post.id)).body.status).toBe("scheduled");
    expect((await plan(post.id, null)).body.error.code).toBe("not_a_draft");
    expect(await actions(post.id)).toContain("post.go_live_cleared token:hush-seo");
  });

  test("CMS-API-022 a refused plan leaves the approval standing and says why, until the plan or the post changes", async () => {
    await draft("plan-refused-target");
    const post = await draft("plan-refused", ["plan-refused-target"]);
    await plan(post.id, null);
    // The linked post is a draft without a plan: it would go live nobody knows when.
    const approved = await approve(post.id);
    expect(approved.status).toBe(200);
    expect([approved.body.status, approved.body.approval.current]).toEqual(["draft", true]);
    expect(approved.body.goLivePlan.refusal).toMatchObject({
      code: "contract_failed",
      problems: ["internal link /blog/plan-refused-target points to plan-refused-target, which is not live yet (a draft); publish or schedule it first"],
    });
    expect(await actions(post.id)).toEqual(["post.created token:hush-seo", "post.go_live_planned token:hush-seo", "post.approved github:owner"].sort());
    // The same plan again (a repeated push) changes nothing and keeps the refusal; a new plan starts afresh.
    expect((await plan(post.id, null)).body.goLivePlan.refusal).not.toBeNull();
    expect((await actions(post.id)).filter((entry) => entry.startsWith("post.go_live_planned"))).toHaveLength(1);
    expect((await plan(post.id, inHours(3))).body.goLivePlan.refusal).toBeNull();
  });

  test("CMS-API-023 posts approved one by one with plans to publish when approved go live together once the posts they link to are", async () => {
    const one = await draft("cycle-one", ["cycle-two"]);
    const two = await draft("cycle-two", ["cycle-one"]);
    await plan(one.id, null);
    await plan(two.id, null);

    // The first approved waits for the post it links to: scheduled now, held by the scheduler.
    const first = await approve(one.id);
    expect([first.body.status, first.body.goLivePlan]).toEqual(["scheduled", null]);
    expect(await publishDuePosts(db)).toMatchObject({ published: [], held: [{ slug: "cycle-one" }] });
    // The second links to the first, which is due: it joins it, and both go live in the same run.
    const second = await approve(two.id);
    expect(second.body.status).toBe("scheduled");
    await db.execute(sql`update posts set published_at = now() - interval '1 second' where id in (${one.id}, ${two.id})`);
    expect((await publishDuePosts(db)).published.map((post) => post.slug).sort()).toEqual(["cycle-one", "cycle-two"]);

    // A post whose linked post goes live at a time waits for it, from the moment it is approved.
    const base = await draft("wait-base");
    const at = inHours(2);
    await plan(base.id, at);
    const follower = await draft("wait-follower", ["wait-base"]);
    await plan(follower.id, null);
    expect((await approve(base.id)).body.publishedAt).toBe(at);
    expect((await approve(follower.id)).body).toMatchObject({ status: "scheduled", publishedAt: at });

    // A plan with a time never goes live before the posts it links to.
    const early = await draft("wait-early", ["wait-base"]);
    await plan(early.id, inHours(1));
    const refused = await approve(early.id);
    expect([refused.body.status, refused.body.goLivePlan.refusal.problems]).toEqual(["draft", [`internal link /blog/wait-base points to wait-base, which goes live at ${at}, after this post`]]);

    // The public publish keeps its strict check: a planned draft is not live.
    const planned = await draft("strict-planned");
    await plan(planned.id, null);
    const strict = await draft("strict-linker", ["strict-planned"]);
    expect((await call("POST", `/v1/posts/${strict.id}/publish`, owner)).status).toBe(422);
  });
});
