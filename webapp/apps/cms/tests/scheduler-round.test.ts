// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The scheduler's publishing round (docs/user-journeys/cms.md, CMS-SCHED-003 to
// CMS-SCHED-007): what can still go live waits, what never can fails once,
// stops being tried and alerts the owner once; the owner approves it again or
// discards it. Every entry point takes one lock, and two rounds never apply
// anything twice.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webhookAlert } from "../src/alerts/webhook";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import { loadConfig } from "../src/config";
import type { Database } from "../src/db/client";
import { auditLog, siteState } from "../src/db/schema";
import { publishingRound, roundLock } from "../src/jobs/round";
import { singleRunner } from "../src/jobs/single-runner";
import { applyWaitingProposals, createDraft, publishDuePosts, publishPost, schedulePost, setGoLivePlan } from "../src/posts/service";
import { applyDueSets } from "../src/sets/service";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("The scheduler's publishing round", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: Database;
  let cms: { db: Database; media: LocalObjectStore };
  let app: ReturnType<typeof createApp>;
  let agent = "";
  let owner = "";
  const alerts: string[] = [];
  const logs: Array<{ level: string; message: string }> = [];
  const round = () => publishingRound(cms, {
    log: (level, message, details) => { logs.push({ level, message }); if (process.env.DEBUG_ROUND) console.log(level, message, JSON.stringify(details)); },
    alert: async (text) => { alerts.push(text); },
    adminUrl: "https://cms.example.com",
  });

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
    cms = { db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "clemii-cms-round-"))) };
    app = createApp(cms);
    agent = await createToken(db, { name: "hush-seo", scopes: ["posts:read", "posts:write"] }, systemActor("test"));
    owner = await ownerSession(db);
  });
  afterAll(async () => { await database?.drop(); });

  const call = async (method: string, path: string, credential: string, body?: unknown) => {
    const response = await app.request(path, {
      method, headers: { ...credentials(credential), ...(body ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  const withLinks = (markdown: string, links: string[]) =>
    markdown.replace("## How does it work?", `${links.map((link) => `See [${link}](/blog/${link}).\n\n`).join("")}## How does it work?`);
  const draftOf = (slug: string, links: string[] = []) => {
    const base = validPost({ slug, keyword: slug.replaceAll("-", " ") });
    return createDraft(db, { ...base, markdown: withLinks(base.markdown, links) }, systemActor("test"));
  };
  const live = async (slug: string) => publishPost(cms, (await draftOf(slug)).id, systemActor("test"), { publishedAt: new Date("2026-11-13T00:00:00Z"), updatedAt: new Date("2026-11-13T00:00:00Z") });
  const scheduled = async (slug: string, links: string[] = []) => schedulePost(cms, (await draftOf(slug, links)).id, new Date(Date.now() + 3600_000), systemActor("test"));
  const due = (id: string) => db.execute(sql`update posts set published_at = now() - interval '1 second' where id = ${id}`);
  const revision = async () => (await db.select({ revision: siteState.revision }).from(siteState))[0]?.revision ?? 0;
  const post = async (id: string) => (await call("GET", `/v1/posts/${id}`, owner)).body;
  /** The agent proposes linking the live post to `links`; the owner approves it, and it waits for them. */
  const approvedUpdate = async (pillar: { id: string; markdown: string }, links: string[]) => {
    const proposed = await call("PUT", `/v1/posts/${pillar.id}/proposal`, agent, { fields: { markdown: withLinks(pillar.markdown, links) }, note: "Link the new article." });
    expect(proposed.status).toBe(200);
    const approved = await call("POST", `/v1/posts/${pillar.id}/proposal/apply`, owner, { contentHash: proposed.body.proposal.contentHash });
    expect(approved.body.proposal.approval).toMatchObject({ refusal: null });
    return proposed.body.proposal.contentHash as string;
  };

  /** Lets the refusals of everything refused so far have lasted past the grace (refusalGraceMinutes). */
  const graceOver = async () => {
    await db.execute(sql`update post_proposals set refused_at = refused_at - interval '31 minutes' where refused_at is not null`);
    await db.execute(sql`update change_sets set refused_at = refused_at - interval '31 minutes' where refused_at is not null`);
  };
  const getSet = async (id: string) => (await call("GET", `/v1/sets/${id}`, owner)).body;

  test("CMS-SCHED-003 an approved update keeps waiting while its linked post is moved (unscheduled and scheduled again)", async () => {
    const pillar = await live("moved-pillar");
    const target = await scheduled("moved-target");
    await approvedUpdate(pillar, ["moved-target"]);
    alerts.length = 0;
    logs.length = 0;
    // How the admin moves a post's time: unschedule it, then schedule it again.
    expect((await call("POST", `/v1/posts/${target.id}/unpublish`, owner)).status).toBe(200);
    await round();
    await round();
    const refused = (await post(pillar.id)).proposal.approval;
    expect(refused).toMatchObject({ refusal: { code: "contract_failed" }, failedAt: null });
    expect(logs.filter((entry) => entry.message.startsWith("An approved update is refused"))).toHaveLength(1);
    await schedulePost(cms, target.id, new Date(Date.now() + 7200_000), systemActor("test"));
    await round();
    expect((await post(pillar.id)).proposal.approval).toMatchObject({ refusal: null, failedAt: null });
    expect(alerts).toEqual([]);
  });

  test("CMS-SCHED-003 an approved update whose linked post stays taken back fails after the grace: not tried again, one alert, and approving it again lets it wait and go live", async () => {
    const pillar = await live("failing-pillar");
    const target = await scheduled("failing-target");
    const hash = await approvedUpdate(pillar, ["failing-target"]);
    alerts.length = 0;

    expect((await call("POST", `/v1/posts/${target.id}/unpublish`, owner)).status).toBe(200);
    await round();
    await graceOver();
    await round();
    const failed = (await post(pillar.id)).proposal.approval;
    expect(failed.refusal).toMatchObject({ code: "contract_failed", problems: ["internal link /blog/failing-target points to failing-target, which is not live yet (a draft); publish or schedule it first"] });
    expect(failed.failedAt).not.toBeNull();
    expect(alerts).toEqual([expect.stringContaining("en/failing-pillar")]);
    expect(alerts[0]).toContain("https://cms.example.com/review/" + pillar.id);
    expect(alerts[0]).not.toContain("\u2014");

    // Not tried again: the next rounds leave it as it is and say nothing, also once its post is scheduled again.
    await round();
    await schedulePost(cms, target.id, new Date(Date.now() + 3600_000), systemActor("test"));
    await round();
    expect((await post(pillar.id)).proposal.approval).toEqual(failed);
    expect(alerts).toHaveLength(1);

    // The owner approves it again: it waits, and goes live in the round that publishes its linked post.
    const again = await call("POST", `/v1/posts/${pillar.id}/proposal/apply`, owner, { contentHash: hash });
    expect(again.body.proposal.approval).toMatchObject({ refusal: null, failedAt: null });
    await due(target.id);
    await round();
    const after = await post(pillar.id);
    expect([after.proposal, after.lastEditedBy]).toEqual([null, "scheduler"]);
    expect(after.rendition.html).toContain('href="/blog/failing-target"');
    expect(alerts).toHaveLength(1);
  });

  test("CMS-SCHED-003 an approved update over a live post the owner edited since fails (live_changed), and the owner discards it", async () => {
    const pillar = await live("edited-pillar");
    const target = await scheduled("edited-target");
    await approvedUpdate(pillar, ["edited-target"]);
    alerts.length = 0;
    await call("PATCH", `/v1/posts/${pillar.id}`, owner, { imageAlt: "A Mac, edited by its owner." });
    await round();
    await graceOver();
    await round();
    await round();
    expect((await post(pillar.id)).proposal.approval).toMatchObject({ refusal: { code: "live_changed" }, failedAt: expect.any(String) });
    expect(alerts).toEqual([expect.stringContaining("en/edited-pillar")]);
    await due(target.id);
    await round();
    expect((await post(pillar.id)).rendition.html).not.toContain("/blog/edited-target");
    expect((await call("DELETE", `/v1/posts/${pillar.id}/proposal`, owner)).body.proposal).toBeNull();
  });

  test("CMS-SCHED-004 an approved set that can no longer go live fails after the grace, and the owner's try again lets it wait and go live", async () => {
    const pillar = await live("set-fail-pillar");
    const target = await scheduled("set-fail-target");
    const set = (await call("POST", "/v1/sets", agent, { title: "Fails once", note: "Link the new article.", publishAt: null })).body;
    expect((await call("PUT", `/v1/posts/${pillar.id}/proposal`, agent, { fields: { markdown: withLinks(pillar.markdown, ["set-fail-target"]) }, note: "Link it.", setId: set.id })).status).toBe(200);
    expect((await call("POST", `/v1/sets/${set.id}/approve`, owner, { hash: (await getSet(set.id)).hash })).body.waits).toHaveLength(1);
    alerts.length = 0;

    expect((await call("POST", `/v1/posts/${target.id}/unpublish`, owner)).status).toBe(200);
    await round();
    expect(await getSet(set.id)).toMatchObject({ status: "approved", refusal: { code: "contract_failed" }, failedAt: null });
    expect(alerts).toEqual([]);
    await graceOver();
    await round();
    const failed = await getSet(set.id);
    expect(failed).toMatchObject({ status: "approved", refusal: { code: "contract_failed" }, failedAt: expect.any(String) });
    expect(alerts).toEqual([expect.stringContaining("Fails once")]);
    expect(alerts[0]).toContain(`https://cms.example.com/sets/${set.id}`);
    await schedulePost(cms, target.id, new Date(Date.now() + 3600_000), systemActor("test"));
    await round();
    expect((await getSet(set.id)).failedAt).toEqual(failed.failedAt);
    expect(alerts).toHaveLength(1);

    // Try again: it waits once more, without the refusal, and goes live with its linked post.
    const retried = await call("POST", `/v1/sets/${set.id}/apply`, owner);
    expect([retried.status, retried.body.error.code]).toEqual([409, "waiting"]);
    expect(await getSet(set.id)).toMatchObject({ refusal: null, failedAt: null });
    await due(target.id);
    await round();
    expect((await getSet(set.id)).status).toBe("applied");
    expect(alerts).toHaveLength(1);
  });

  test("CMS-SCHED-005 an update or a set waiting for a draft that goes live only once the owner approves it fails after 14 days, with one alert for the round", async () => {
    const pillar = await live("undated-pillar");
    const planned = await draftOf("undated-planned");
    await setGoLivePlan(db, planned.id, null, systemActor("test"));
    await approvedUpdate(pillar, ["undated-planned"]);
    const set = (await call("POST", "/v1/sets", agent, { title: "Waits for an undated draft", note: "Link it.", publishAt: null })).body;
    const member = await live("undated-set-pillar");
    await call("PUT", `/v1/posts/${member.id}/proposal`, agent, { fields: { markdown: withLinks(member.markdown, ["undated-planned"]) }, note: "Link it.", setId: set.id });
    await call("POST", `/v1/sets/${set.id}/approve`, owner, { hash: (await getSet(set.id)).hash });
    alerts.length = 0;

    await round();
    expect((await post(pillar.id)).proposal.approval.refusal).toBeNull();
    expect((await getSet(set.id)).refusal).toBeNull();
    expect(alerts).toEqual([]);

    // Fourteen days after the approval it stops waiting and fails at once, without a grace: it already waited.
    await db.execute(sql`update post_proposals set approved_at = now() - interval '14 days 1 minute' where post_id = ${pillar.id}`);
    await db.execute(sql`update change_sets set approved_at = now() - interval '14 days 1 minute' where id = ${set.id}`);
    await round();
    await round();
    const approval = (await post(pillar.id)).proposal.approval;
    expect(approval).toMatchObject({ refusal: { code: "wait_expired" }, failedAt: expect.any(String) });
    expect(approval.refusal.message).toContain("undated-planned");
    expect(await getSet(set.id)).toMatchObject({ refusal: { code: "wait_expired" }, failedAt: expect.any(String) });
    // Both in one message: a burst of webhooks would run into Slack's rate limit.
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toStartWith("clemii CMS, 2 things need you:");
    expect(alerts[0]).toContain("en/undated-pillar");
    expect(alerts[0]).toContain("Waits for an undated draft");
  });

  test("CMS-SCHED-006 a due post held for a link to a post that is not live alerts once per scheduled time", async () => {
    const target = await scheduled("held-alert-target");
    const held = await scheduled("held-alert-post", ["held-alert-target"]);
    expect((await call("POST", `/v1/posts/${target.id}/unpublish`, owner)).status).toBe(200);
    await due(held.id);
    alerts.length = 0;
    logs.length = 0;
    await round();
    await round();
    expect((await post(held.id)).status).toBe("scheduled");
    expect(alerts).toEqual([expect.stringContaining("en/held-alert-post")]);
    expect(logs.filter((entry) => entry.message.startsWith("Holding a due post"))).toHaveLength(1);
    // Rescheduled, a new hold is a new alert.
    await db.execute(sql`update posts set published_at = now() - interval '1 minute' where id = ${held.id}`);
    await round();
    expect(alerts).toHaveLength(2);
  });

  test("CMS-SCHED-007 two rounds at once: one runs, the other skips, and nothing goes live twice", async () => {
    const pillar = await live("race-pillar");
    const target = await scheduled("race-target");
    await approvedUpdate(pillar, ["race-target"]);
    await due(target.id);
    const before = await revision();
    alerts.length = 0;
    // The first round holds the lock until the second has tried it.
    let started!: () => void;
    let secondTried!: () => void;
    const holding = new Promise<void>((resolve) => { started = resolve; });
    const tried = new Promise<void>((resolve) => { secondTried = resolve; });
    const first = singleRunner(db, roundLock, async () => { started(); await tried; await round(); });
    await holding;
    const second = await singleRunner(db, roundLock, async () => { await round(); });
    secondTried();
    expect([second, await first]).toEqual([false, true]);
    expect((await post(pillar.id)).rendition.html).toContain('href="/blog/race-target"');
    // One revision publishes the post, one applies the update.
    expect(await revision()).toBe(before + 2);
    expect(alerts).toEqual([]);
  });

  test("CMS-SCHED-007 two unlocked apply runs at once apply an update and a set once, and neither counts the other's win as a failure", async () => {
    const pillar = await live("unlocked-pillar");
    const target = await live("unlocked-target");
    // Approved while the target was scheduled, and live since.
    await db.execute(sql`update posts set status = 'scheduled', published_at = now() + interval '1 hour' where id = ${target.id}`);
    await approvedUpdate(pillar, ["unlocked-target"]);
    const setPillar = await live("unlocked-set-pillar");
    const set = (await call("POST", "/v1/sets", agent, { title: "Raced", note: "Link it.", publishAt: null })).body;
    await call("PUT", `/v1/posts/${setPillar.id}/proposal`, agent, { fields: { markdown: withLinks(setPillar.markdown, ["unlocked-target"]) }, note: "Link it.", setId: set.id });
    await call("POST", `/v1/sets/${set.id}/approve`, owner, { hash: (await call("GET", `/v1/sets/${set.id}`, owner)).body.hash });
    await db.execute(sql`update posts set status = 'published', published_at = '2026-11-13T00:00:00Z' where id = ${target.id}`);

    const [first, second] = await Promise.all([applyWaitingProposals(cms), applyWaitingProposals(cms)]);
    expect(first.applied.length + second.applied.length).toBe(1);
    expect([...first.failed, ...second.failed, ...first.refused, ...second.refused]).toEqual([]);
    const sets = await Promise.all([applyDueSets(cms), applyDueSets(cms)]);
    expect(sets[0].applied.length + sets[1].applied.length).toBe(1);
    expect([...sets[0].failed, ...sets[1].failed, ...sets[0].refused, ...sets[1].refused]).toEqual([]);
    const entries = await db.select({ action: auditLog.action, postId: auditLog.postId, setId: auditLog.setId }).from(auditLog);
    expect(entries.filter((entry) => entry.action === "post.update_applied" && entry.postId === pillar.id)).toHaveLength(1);
    expect(entries.filter((entry) => entry.action === "set.applied" && entry.setId === set.id)).toHaveLength(1);
    expect((await post(pillar.id)).proposal).toBeNull();
    expect((await call("GET", `/v1/sets/${set.id}`, owner)).body).toMatchObject({ status: "applied", refusal: null });
  });

  test("CMS-SCHED-007 applying locks the posts it links to: one being written at that moment is tried again next round, never failed", async () => {
    const pillar = await live("locked-pillar");
    const target = await scheduled("locked-target");
    await approvedUpdate(pillar, ["locked-target"]);
    await due(target.id);
    // Published by this round's due step, then held by a writer while the update is applied.
    const now = new Date(Date.now() + 1000);
    await publishDuePosts(db);
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => { locked = resolve; });
    const writer = db.transaction(async (tx) => {
      await tx.execute(sql`select id from posts where id = ${target.id} for update`);
      locked();
      await new Promise<void>((resolve) => { release = resolve; });
    });
    await isLocked;
    const busy = await applyWaitingProposals(cms, now);
    release();
    await writer;
    expect(busy).toMatchObject({ applied: [], failed: [], held: [{ slug: "locked-pillar", code: "changed" }] });
    expect((await post(pillar.id)).proposal.approval.refusal).toBeNull();
    expect((await applyWaitingProposals(cms, now)).applied.map((item) => item.slug)).toEqual(["locked-pillar"]);
  });
});

describe("The alert webhook", () => {
  test("CMS-SCHED-008 an alert is one JSON message with text; a failed delivery is logged without the URL and never throws", async () => {
    const sent: Array<{ url: string; body: unknown }> = [];
    const logged: Array<Record<string, unknown>> = [];
    const log = (_level: string, message: string, details: Record<string, unknown> = {}) => { logged.push({ message, ...details }); };
    await webhookAlert("https://hooks.example.com/secret-path", log, (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return new Response("ok");
    }) as unknown as typeof fetch)("A set failed.");
    expect(sent).toEqual([{ url: "https://hooks.example.com/secret-path", body: { text: "A set failed." } }]);

    logged.length = 0;
    await webhookAlert("https://hooks.example.com/secret-path", log, (async () => { throw new Error("fetch to https://hooks.example.com/secret-path failed"); }) as unknown as typeof fetch)("Again.");
    await webhookAlert("https://hooks.example.com/secret-path", log, (async () => new Response("no", { status: 500 })) as unknown as typeof fetch)("Again.");
    expect(logged.map((entry) => entry.message)).toEqual(["Alert", "Sending an alert to the webhook failed", "Alert", "Sending an alert to the webhook failed"]);
    expect(JSON.stringify(logged)).not.toContain("secret-path");
  });

  test("CMS-SCHED-008 CMS_ALERT_WEBHOOK_URL is optional and must be an HTTPS URL, named in errors without its value", () => {
    const base = { CMS_DATABASE_URL: "postgresql://localhost/cms" };
    expect(loadConfig(base).alertWebhookUrl).toBeUndefined();
    expect(loadConfig({ ...base, CMS_ALERT_WEBHOOK_URL: "https://hooks.slack.com/services/T/B/x" }).alertWebhookUrl).toBe("https://hooks.slack.com/services/T/B/x");
    expect(() => loadConfig({ ...base, CMS_ALERT_WEBHOOK_URL: "http://hooks.example.com/secret" })).toThrow("CMS_ALERT_WEBHOOK_URL must use HTTPS");
    expect(() => loadConfig({ ...base, CMS_ALERT_WEBHOOK_URL: "not a url secret" })).toThrow(/^CMS_ALERT_WEBHOOK_URL must be a URL$/);
  });
});
