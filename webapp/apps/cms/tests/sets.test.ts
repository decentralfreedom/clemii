// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Change sets (docs/user-journeys/cms.md, CMS-SET-001 to CMS-SET-007): an agent
// gathers a new article and the proposed update of a live post that links to
// it in one set; the owner reviews and approves the set once, and both go live
// together in one transaction and one site revision. Without the owner's
// approval of the whole set as it is, nothing goes live.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import type { Database } from "../src/db/client";
import { postRenditions, siteChanges, siteState } from "../src/db/schema";
import { applyWaitingProposals, createDraft, publishDuePosts, publishPost, schedulePost } from "../src/posts/service";
import { applyDueSets } from "../src/sets/service";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("Change sets", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let db: Database;
  let cms: { db: Database; media: LocalObjectStore };
  let app: ReturnType<typeof createApp>;
  let agent = "";
  let publisher = "";
  let owner = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    db = database.db;
    cms = { db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "clemii-cms-sets-"))) };
    app = createApp(cms);
    // The hush-seo skill's token: drafts, proposals and sets, never going live.
    agent = await createToken(db, { name: "hush-seo", scopes: ["posts:read", "posts:write"] }, systemActor("test"));
    // Even with every scope, a token is an agent and never approves.
    publisher = await createToken(db, { name: "publisher", scopes: ["posts:read", "posts:write", "posts:publish"] }, systemActor("test"));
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
  const withLinks = (links: string[]) => validPost().markdown.replace("## How does it work?", `${links.map((link) => `See [${link}](/blog/${link}).\n\n`).join("")}## How does it work?`);
  /** A valid draft the agent wrote, linking to the given articles. */
  const draft = async (slug: string, links: string[] = []) => {
    const { status, body } = await call("POST", "/v1/posts", agent, validPost({ slug, keyword: `${slug} keyword`, markdown: withLinks(links) }));
    expect(status).toBe(201);
    return body as { id: string; slug: string; contentHash: string };
  };
  /** A live post, as the owner published it before. */
  const live = async (slug: string) => {
    const post = await createDraft(db, validPost({ slug, keyword: `${slug} keyword` }), systemActor("test"));
    return publishPost(cms, post.id, systemActor("test"), { publishedAt: new Date("2026-11-13T00:00:00Z"), updatedAt: new Date("2026-11-13T00:00:00Z") });
  };
  const createSet = async (title: string, publishAt: string | null = null, credential = agent) => {
    const { status, body } = await call("POST", "/v1/sets", credential, { title, note: "A cluster article and the pillar's link to it.", publishAt });
    expect(status).toBe(201);
    return body as { id: string; hash: string; status: string };
  };
  const getSet = async (id: string, credential = owner) => (await call("GET", `/v1/sets/${id}`, credential)).body;
  const add = (setId: string, postId: string, credential = agent) => call("POST", `/v1/sets/${setId}/members`, credential, { postId });
  const propose = (postId: string, links: string[], setId?: string, credential = agent) => call("PUT", `/v1/posts/${postId}/proposal`, credential, {
    fields: { markdown: withLinks(links) }, note: "Link the new cluster article.", ...(setId ? { setId } : {}),
  });
  const approve = async (id: string) => call("POST", `/v1/sets/${id}/approve`, owner, { hash: (await getSet(id)).hash });
  const revision = async () => (await db.select({ revision: siteState.revision }).from(siteState))[0]?.revision ?? 0;
  const setEntries = async (id: string) => ((await call("GET", "/v1/audit?area=posts&limit=100", owner)).body.entries as Array<{ action: string; actor: string; setId: string | null; setHash: string | null }>)
    .filter((entry) => entry.setId === id);
  const post = async (id: string) => (await call("GET", `/v1/posts/${id}`, owner)).body;
  const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

  test("CMS-SET-001 a new draft and a proposal linking to it pass the contract inside their set; outside it the link is a problem", async () => {
    const pillar = await live("set-pillar");
    const cluster = await draft("set-cluster");
    const set = await createSet("Cluster: local speech to text");
    expect(set).toMatchObject({ status: "open", members: [], problems: null });

    // Outside a set, a live post may not link to a draft.
    const alone = await propose(pillar.id, ["set-cluster"]);
    expect([alone.status, alone.body.error.code]).toEqual([422, "contract_failed"]);
    expect(alone.body.error.problems).toContain("internal link /blog/set-cluster points to set-cluster, which is not live yet (a draft); publish or schedule it first");

    // Inside the set, the draft counts as going live with it.
    expect((await add(set.id, cluster.id)).status).toBe(200);
    const proposed = await propose(pillar.id, ["set-cluster"], set.id);
    expect(proposed.status).toBe(200);
    expect(proposed.body.changeSet).toEqual({ id: set.id, title: "Cluster: local speech to text" });
    const checked = await getSet(set.id, agent);
    expect(checked.status).toBe("open");
    expect(checked.problems).toEqual([]);
    expect(checked.members.map((member: any) => [member.post.slug, member.kind, member.check.problems])).toEqual([
      ["set-cluster", "draft", []], ["set-pillar", "proposal", []],
    ]);
    // The links between members, and each post rendered as it goes live.
    const pillarMember = checked.members.find((member: any) => member.post.id === pillar.id);
    expect(pillarMember.check.links).toEqual([cluster.id]);
    expect(pillarMember.check.rendition.html).toContain('href="/blog/set-cluster"');
    expect(pillarMember.proposal.markdown).toContain("(/blog/set-cluster)");

    // A member linking to a post neither live nor in the set stays a problem, and such a set cannot be approved.
    await draft("set-outsider");
    const other = await createSet("Linking out");
    const linking = await draft("set-linking", ["set-outsider"]);
    await add(other.id, linking.id);
    const refused = await getSet(other.id);
    expect(refused.problems).toEqual(["en/set-linking: internal link /blog/set-outsider points to set-outsider, which is not live yet (a draft); publish or schedule it first"]);
    const notApproved = await approve(other.id);
    expect([notApproved.status, notApproved.body.error.code]).toEqual([422, "contract_failed"]);
    expect((await getSet(other.id)).approval).toBeNull();

    // Every step is in the audit log with the set's hash.
    expect((await setEntries(set.id)).map((entry) => `${entry.action} ${entry.actor}`).sort()).toEqual([
      "set.created token:hush-seo", "set.member_added token:hush-seo", "set.member_added token:hush-seo",
    ]);
    expect((await setEntries(set.id)).every((entry) => /^[0-9a-f]{64}$/.test(entry.setHash ?? ""))).toBe(true);
  });

  test("CMS-SET-002 the owner approves the set once and both posts go live together in one site revision", async () => {
    const pillar = await live("together-pillar");
    const cluster = await draft("together-cluster", ["together-pillar"]);
    const set = await createSet("Together");
    await add(set.id, cluster.id);
    await propose(pillar.id, ["together-cluster"], set.id);
    // Neither goes live on its own while it is in the set.
    expect((await call("POST", `/v1/posts/${cluster.id}/publish`, owner)).body.error.code).toBe("in_change_set");
    const proposal = (await call("GET", `/v1/posts/${pillar.id}/proposal`, owner)).body;
    expect((await call("POST", `/v1/posts/${pillar.id}/proposal/apply`, owner, { contentHash: proposal.contentHash })).body.error.code).toBe("in_change_set");

    const before = await revision();
    const approved = await approve(set.id);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: "applied", approval: { approvedBy: "github:owner", current: true }, refusal: null });
    const after = await revision();
    expect(after).toBe(before + 1);
    expect(approved.body.appliedRevision).toBe(after);

    const published = await post(cluster.id);
    expect(published).toMatchObject({ status: "published", changeSet: null });
    const updated = await post(pillar.id);
    expect(updated).toMatchObject({ status: "published", proposal: null, changeSet: null });
    expect(updated.markdown).toContain("(/blog/together-cluster)");
    expect(updated.rendition.html).toContain('href="/blog/together-cluster"');
    // One site revision names both pages (and the blog index); the new post went live with it.
    const changed = await db.select({ path: siteChanges.path }).from(siteChanges).where(eq(siteChanges.revision, after));
    expect(changed.map((row) => row.path).sort()).toEqual(["/blog", "/blog/together-cluster", "/blog/together-pillar"]);
    const [rendition] = await db.select({ revision: postRenditions.publishedRevision }).from(postRenditions).where(eq(postRenditions.postId, cluster.id));
    expect(rendition!.revision).toBe(after);

    expect((await setEntries(set.id)).map((entry) => `${entry.action} ${entry.actor}`).sort()).toEqual([
      "set.applied github:owner", "set.approved github:owner", "set.created token:hush-seo", "set.member_added token:hush-seo", "set.member_added token:hush-seo",
    ]);
    const history = (await call("GET", `/v1/audit?postId=${pillar.id}`, owner)).body.entries.map((entry: any) => entry.action);
    expect(history).toContain("post.update_applied");
    // An applied set no longer changes.
    expect((await add(set.id, (await draft("together-late")).id)).body.error.code).toBe("not_open");
  });

  test("CMS-SET-003 a push after the approval lapses it: applying is refused, and the scheduler waits, until the owner approves again", async () => {
    const pillar = await live("lapse-pillar");
    const cluster = await draft("lapse-cluster");
    const set = await createSet("Lapsing", inSeconds(3600));
    await add(set.id, cluster.id);
    await propose(pillar.id, ["lapse-cluster"], set.id);
    const reviewed = await getSet(set.id);
    // The owner approves what they saw: a change made meanwhile is refused.
    expect((await call("PATCH", `/v1/posts/${cluster.id}`, agent, { imageAlt: "A Mac, described once more." })).status).toBe(200);
    const stale = await call("POST", `/v1/sets/${set.id}/approve`, owner, { hash: reviewed.hash });
    expect([stale.status, stale.body.error.code]).toEqual([409, "changed_since_review"]);

    const approved = await approve(set.id);
    expect(approved.body).toMatchObject({ status: "approved", approval: { current: true } });
    // With a time, nothing goes live at approval.
    expect((await post(cluster.id)).status).toBe("draft");

    // The agent pushes the draft again: the approval lapses, once in the log.
    await call("PATCH", `/v1/posts/${cluster.id}`, agent, { imageAlt: "A Mac, changed after the approval." });
    await call("PATCH", `/v1/posts/${cluster.id}`, agent, { imageAlt: "A Mac, changed twice after the approval." });
    const lapsed = await getSet(set.id);
    expect(lapsed).toMatchObject({ status: "open", approval: { current: false } });
    expect((await setEntries(set.id)).filter((entry) => entry.action === "set.approval_lapsed").map((entry) => entry.actor)).toEqual(["token:hush-seo"]);
    const refused = await call("POST", `/v1/sets/${set.id}/apply`, owner);
    expect([refused.status, refused.body.error.code]).toEqual([409, "approval_lapsed"]);

    // The scheduler does not apply a lapsed set when its time comes.
    const due = await createSet("Due soon", inSeconds(2));
    const dueDraft = await draft("lapse-due");
    await add(due.id, dueDraft.id);
    expect((await approve(due.id)).body.status).toBe("approved");
    await call("PATCH", `/v1/posts/${dueDraft.id}`, agent, { imageAlt: "A Mac, changed before its time." });
    await Bun.sleep(2_500);
    expect((await applyDueSets(cms)).applied.map((applied) => applied.id)).not.toContain(due.id);
    expect((await post(dueDraft.id)).status).toBe("draft");

    // Approved again, the scheduler applies it once due, as the scheduler.
    expect((await approve(due.id)).body.status).toBe("applied");
    expect((await post(dueDraft.id)).status).toBe("published");
    const timed = await createSet("Timed", inSeconds(2));
    const timedDraft = await draft("lapse-timed");
    await add(timed.id, timedDraft.id);
    expect((await approve(timed.id)).body.status).toBe("approved");
    await Bun.sleep(2_500);
    expect((await applyDueSets(cms)).applied.map((applied) => applied.id)).toContain(timed.id);
    expect((await post(timedDraft.id)).status).toBe("published");
    expect((await setEntries(timed.id)).map((entry) => `${entry.action} ${entry.actor}`)).toContain("set.applied scheduler");
  }, 20_000);

  test("CMS-SET-004 no token approves or applies a set, whatever its scopes, and every attempt is logged", async () => {
    const set = await createSet("Not for tokens");
    const cluster = await draft("token-cluster");
    await add(set.id, cluster.id);
    const { hash } = await getSet(set.id);
    for (const credential of [agent, publisher]) {
      for (const action of ["approve", "apply"]) {
        const refused = await call("POST", `/v1/sets/${set.id}/${action}`, credential, { hash });
        expect([refused.status, refused.body.error.code]).toEqual([403, "owner_only"]);
      }
    }
    // Without a credential, there is no one to log.
    expect((await app.request(`/v1/sets/${set.id}/approve`, { method: "POST" })).status).toBe(401);
    expect(await getSet(set.id)).toMatchObject({ status: "open", approval: null });
    expect((await post(cluster.id)).status).toBe("draft");
    const attempts = (await setEntries(set.id)).filter((entry) => entry.action === "set.approval_refused");
    expect(attempts.map((entry) => entry.actor).sort()).toEqual(["token:hush-seo", "token:hush-seo", "token:publisher", "token:publisher"]);
    expect(attempts.every((entry) => entry.setHash === hash)).toBe(true);
    // Reading the log stays the owner's.
    expect((await call("GET", "/v1/audit", publisher)).status).toBe(403);
  });

  test("CMS-SET-005 a member failing its final check blocks the whole set: nothing changes, and the set says why", async () => {
    const linked = await live("blocked-linked");
    const pillar = await live("blocked-pillar");
    const cluster = await draft("blocked-cluster", ["blocked-linked"]);
    const set = await createSet("Blocked", inSeconds(2));
    await add(set.id, cluster.id);
    await propose(pillar.id, ["blocked-cluster"], set.id);
    expect((await approve(set.id)).body.status).toBe("approved");
    // The owner takes back a post a member links to, outside the set; the set itself is unchanged.
    expect((await call("POST", `/v1/posts/${linked.id}/unpublish`, owner)).status).toBe(200);
    expect((await getSet(set.id)).status).toBe("approved");
    const pillarBefore = await post(pillar.id);
    const before = await revision();
    await Bun.sleep(2_500);

    // Refused, it is tried again for the grace (a moved post comes back); once that is over, it fails.
    expect((await applyDueSets(cms)).refused.map((item) => item.id)).toContain(set.id);
    await db.execute(sql`update change_sets set refused_at = refused_at - interval '31 minutes' where id = ${set.id}`);
    const { applied, failed } = await applyDueSets(cms);
    expect(applied.map((item) => item.id)).not.toContain(set.id);
    const reason = "en/blocked-cluster: internal link /blog/blocked-linked points to blocked-linked, which is not live yet (a draft); publish or schedule it first";
    expect(failed.find((item) => item.id === set.id)).toMatchObject({ code: "contract_failed", problems: [reason] });
    // Nothing of the set changed: the draft is a draft, the proposal waits, the live post and the site are as they were.
    expect(await revision()).toBe(before);
    expect((await post(cluster.id)).status).toBe("draft");
    const pillarAfter = await post(pillar.id);
    expect([pillarAfter.markdown, pillarAfter.updatedAt, Boolean(pillarAfter.proposal)]).toEqual([pillarBefore.markdown, pillarBefore.updatedAt, true]);
    const refused = await getSet(set.id);
    expect(refused).toMatchObject({ status: "approved", refusal: { code: "contract_failed", problems: [reason] } });
    // The owner's apply says the same, with every problem.
    const again = await call("POST", `/v1/sets/${set.id}/apply`, owner);
    expect([again.status, again.body.error.problems]).toEqual([422, [reason]]);

    // It failed: once the linked post is live again, the scheduler still leaves it; the owner's try again applies it.
    await publishPost(cms, linked.id, systemActor("test"));
    expect(await applyDueSets(cms)).toMatchObject({ applied: [], failed: [] });
    expect((await call("POST", `/v1/sets/${set.id}/apply`, owner)).status).toBe(200);
    expect(await getSet(set.id)).toMatchObject({ status: "applied", refusal: null });
  }, 20_000);

  test("CMS-SET-006 the owner editing a live member makes the set outdated until the agent pushes the update again", async () => {
    const pillar = await live("outdated-pillar");
    const cluster = await draft("outdated-cluster");
    const set = await createSet("Outdated");
    await add(set.id, cluster.id);
    await propose(pillar.id, ["outdated-cluster"], set.id);
    expect((await call("PATCH", `/v1/posts/${pillar.id}`, owner, { imageAlt: "A Mac, as its owner described it." })).status).toBe(200);
    const outdated = await getSet(set.id);
    expect(outdated.status).toBe("outdated");
    expect(outdated.problems).toEqual(["en/outdated-pillar: the live post changed after this update was proposed; push the update again"]);
    const refused = await approve(set.id);
    expect([refused.status, refused.body.error.code]).toEqual([409, "outdated"]);

    // The agent pushes again; a post in a set proposes into its set without naming it.
    expect((await propose(pillar.id, ["outdated-cluster"])).status).toBe(200);
    expect((await getSet(set.id)).status).toBe("open");
    expect((await approve(set.id)).body.status).toBe("applied");
    expect((await post(pillar.id)).imageAlt).toBe("A Mac, as its owner described it.");
  });

  test("withdrawing keeps every draft and proposal; a post is in one open set, takes no plan of its own, and only the set's agent or the owner changes the set", async () => {
    const pillar = await live("withdraw-pillar");
    const cluster = await draft("withdraw-cluster");
    const set = await createSet("Withdrawn");
    await add(set.id, cluster.id);
    await propose(pillar.id, ["withdraw-cluster"], set.id);

    // One open set per post; a live post joins with its proposal only; a draft with its own plan joins none.
    const second = await createSet("Second");
    expect((await add(second.id, cluster.id)).body.error.code).toBe("in_other_set");
    const bare = await live("withdraw-bare");
    expect((await add(second.id, bare.id)).body.error.code).toBe("no_proposal");
    const planned = await draft("withdraw-planned");
    await call("PUT", `/v1/posts/${planned.id}/go-live-plan`, agent, { publishAt: null });
    expect((await add(second.id, planned.id)).body.error.code).toBe("has_go_live_plan");
    expect((await call("PUT", `/v1/posts/${cluster.id}/go-live-plan`, agent, { publishAt: null })).body.error.code).toBe("in_change_set");
    // Adding a member again changes nothing.
    expect((await add(set.id, cluster.id)).body.members).toHaveLength(2);

    // Another agent neither changes nor withdraws the set.
    expect((await call("DELETE", `/v1/sets/${set.id}`, publisher)).body.error.code).toBe("owner_only");
    expect((await call("DELETE", `/v1/sets/${set.id}/members/${cluster.id}`, publisher)).body.error.code).toBe("owner_only");
    expect((await add(set.id, planned.id, publisher)).body.error.code).toBe("owner_only");

    const withdrawn = await call("DELETE", `/v1/sets/${set.id}`, agent);
    expect(withdrawn.body).toMatchObject({ status: "withdrawn" });
    // The draft and the proposal stay, outside any set, and work as before.
    expect(await post(cluster.id)).toMatchObject({ status: "draft", changeSet: null, markdown: validPost().markdown });
    expect(await post(pillar.id)).toMatchObject({ status: "published", changeSet: null, proposal: { current: true } });
    expect((await add(second.id, cluster.id)).status).toBe(200);
    expect((await call("DELETE", `/v1/sets/${second.id}/members/${cluster.id}`, agent)).body.members).toHaveLength(0);
    expect((await call("POST", `/v1/posts/${cluster.id}/publish`, owner)).body.status).toBe("published");
    expect((await call("DELETE", `/v1/sets/${set.id}`, agent)).body.error.code).toBe("not_open");
    expect((await setEntries(set.id)).map((entry) => entry.action)).toContain("set.withdrawn");

    // Lists show sets newest first; a time in the past is refused.
    const listed = (await call("GET", "/v1/sets?state=withdrawn", agent)).body.sets.map((item: any) => item.id);
    expect(listed).toContain(set.id);
    expect((await call("POST", "/v1/sets", agent, { title: "Late", note: "Too late.", publishAt: "2020-01-01T00:00:00Z" })).body.error.code).toBe("not_in_future");
  });

  test("CMS-SET-007 a set to go live when approved that links to posts going live later is approved, waits for them and goes live once they are", async () => {
    const pillar = await live("waits-pillar");
    const at = new Date(Date.now() + 3 * 3600_000);
    const later = await schedulePost(cms, (await createDraft(db, validPost({ slug: "waits-later", keyword: "waits later keyword" }), systemActor("test"))).id, at, systemActor("test"));
    const cluster = await draft("waits-cluster", ["waits-later"]);
    const set = await createSet("Waits for a scheduled article");
    await add(set.id, cluster.id);
    // The pushes the CMS refused before: an update linking to a post scheduled after the set.
    const proposed = await propose(pillar.id, ["waits-cluster", "waits-later"], set.id);
    expect(proposed.status).toBe(200);
    const checked = await getSet(set.id);
    expect(checked.problems).toEqual([]);
    const message = `waits for waits-later, goes live ${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
    expect(checked.members.map((member: any) => member.check.waits.map((wait: any) => wait.message))).toEqual([[message], [message]]);

    // The owner approves it at once: nothing goes live yet, and the set names what it waits for.
    const before = await revision();
    const approved = await approve(set.id);
    expect(approved).toMatchObject({ status: 200, body: { status: "approved", refusal: null, waits: [{ slug: "waits-later", at: at.toISOString(), message }] } });
    expect(await revision()).toBe(before);
    expect((await post(cluster.id)).status).toBe("draft");
    // Applying now is refused while it waits, which is no refusal of the set.
    const early = await call("POST", `/v1/sets/${set.id}/apply`, owner);
    expect([early.status, early.body.error.code]).toEqual([409, "waiting"]);
    expect((await getSet(set.id)).refusal).toBeNull();
    expect(await applyDueSets(cms)).toMatchObject({ applied: [], failed: [], held: [], waiting: [{ id: set.id }] });

    // Taken back to a draft meanwhile: the set fails and says why; nothing goes live.
    expect((await call("POST", `/v1/posts/${later.id}/unpublish`, owner)).status).toBe(200);
    await applyDueSets(cms);
    await db.execute(sql`update change_sets set refused_at = refused_at - interval '31 minutes' where id = ${set.id}`);
    const refused = await applyDueSets(cms);
    expect(refused.failed.find((item) => item.id === set.id)?.problems).toContain("en/waits-cluster: internal link /blog/waits-later points to waits-later, which is not live yet (a draft); publish or schedule it first");
    expect(await getSet(set.id)).toMatchObject({ status: "approved", refusal: { code: "contract_failed" } });
    expect(await revision()).toBe(before);

    // Scheduled again, it stays failed until the owner tries it again; then it waits, and the round that publishes the post applies the set too.
    await schedulePost(cms, later.id, new Date(Date.now() + 3600_000), systemActor("test"));
    expect((await applyDueSets(cms)).waiting.map((item) => item.id)).toEqual([]);
    expect((await call("POST", `/v1/sets/${set.id}/apply`, owner)).body.error.code).toBe("waiting");
    expect((await applyDueSets(cms)).waiting.map((item) => item.id)).toEqual([set.id]);
    expect((await getSet(set.id)).refusal).toBeNull();
    await db.execute(sql`update posts set published_at = now() - interval '1 second' where id = ${later.id}`);
    expect((await publishDuePosts(db)).published.map((item) => item.slug)).toEqual(["waits-later"]);
    expect((await applyDueSets(cms)).applied.map((item) => item.id)).toEqual([set.id]);
    expect(await getSet(set.id)).toMatchObject({ status: "applied", waits: [] });
    expect((await post(cluster.id)).status).toBe("published");
    expect((await post(pillar.id)).rendition.html).toContain('href="/blog/waits-later"');
  });

  test("a proposal approved on its own and waiting no longer goes live on its own once it joins a set", async () => {
    const pillar = await live("joined-pillar");
    await schedulePost(cms, (await createDraft(db, validPost({ slug: "joined-later", keyword: "joined later keyword" }), systemActor("test"))).id, new Date(Date.now() + 3600_000), systemActor("test"));
    const proposed = await propose(pillar.id, ["joined-later"]);
    const approved = await call("POST", `/v1/posts/${pillar.id}/proposal/apply`, owner, { contentHash: proposed.body.proposal.contentHash });
    expect(approved.body.proposal.approval).not.toBeNull();
    const set = await createSet("Joined later");
    expect((await add(set.id, pillar.id)).status).toBe(200);
    expect((await post(pillar.id)).proposal.approval).toBeNull();
    expect((await applyWaitingProposals(cms)).waiting.map((item) => item.slug)).not.toContain("joined-pillar");
  });
});
