// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Change sets (PRD: change sets): one review for work that belongs together. An
// agent gathers new drafts and proposed updates of live posts in a set; the
// owner reviews them on one page and approves the set as a whole, by its hash
// (sets/members.ts), so nothing changed, added or removed after the review is
// approved unseen. A set with any member problem cannot be approved.
//
// Inside a set, the members count as going live together at the set's time, as
// an import's articles do (contract.ts CoPublished): a member may link to
// another, while a link to a post neither live nor in the set stays a problem.
//
// Approving carries out the set's go-live plan: at once, or at its time by the
// scheduler (applyDueSets). A set to go live when approved may link to posts
// outside it that go live later (scheduled, or drafts with a go-live plan), as
// a draft's plan may (contract.ts linkedPlans): approving then stores what it
// waits for, and the scheduler applies it once they are live. Applying runs in one transaction: every draft is
// published and every proposal applied, through publishing's and applying's own
// checks, then one site revision records every changed page. If any member is
// refused, nothing changes and the set keeps why; the approval stands, but the
// scheduler no longer tries it (it failed) until the owner tries it again or
// approves it again (applyDueSets). Only the
// owner approves or applies (routes/sets.ts); agents create, fill, read and
// withdraw their sets. Withdrawing leaves every draft and proposal as it is.
// Every step writes its audit entry with the set's hash, in its transaction.
import { linkedSitePaths } from "@clemii/article/markdown";
import { blogPath, type BlogLanguage } from "@clemii/article/taxonomy";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { recordAudit } from "../audit/log";
import { isAgent, systemActor, type Actor } from "../auth/tokens";
import { sameMillisecond, type Database } from "../db/client";
import { changeSetMembers, changeSets, postProposals, posts } from "../db/schema";
import { writeRenditions, type Cms } from "../media/service";
import { checkPost, describeWait, loadedWaits, mergeWaits, storedWaits, type CoPublished, type LinkWait } from "../posts/contract";
import { PostError } from "../posts/errors";
import { editableFields, postFields, type PostFields, type PostPatch } from "../posts/fields";
import { loadPosts, noApproval, prepareGoingLive, proposeUpdate, failsNow, refusalKind, requireWaitBound, waitsFor, writeTogether, type GoingLive, type Post, type Refused } from "../posts/service";
import { currentSetHash, memberKind, noteSetChanges, setHash } from "./members";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Transaction;

export type SetStatus = "open" | "approved" | "applied" | "withdrawn" | "outdated";

export type SetMember = {
  post: Post;
  /** A draft goes live as it is; a live post takes its proposed update; "missing": a live post without one. */
  kind: ReturnType<typeof memberKind>;
  /** The proposed update's fields, for a live member that has one. */
  proposed: PostFields | null;
  addedBy: string;
  addedAt: Date;
};

export type ChangeSet = {
  id: string; title: string; note: string; createdBy: string; createdAt: Date;
  /** When the set goes live once approved; null: as soon as the owner approves it. */
  publishAt: Date | null;
  /**
   * open; approved (the owner's approval covers the set as it is); applied;
   * withdrawn; outdated (a live member changed after its update was proposed).
   */
  status: SetStatus;
  /** Names the set as it is now (sets/members.ts); the owner approves it by this. */
  hash: string;
  approval: { approvedBy: string; approvedAt: Date; current: boolean } | null;
  /** Why applying the approved set was last refused; cleared by the next approval. */
  refusal: { code: string; message: string; problems: string[]; at: Date } | null;
  /** When the scheduler gave up on it (applyDueSets): not tried again until the owner tries it or approves it again. */
  failedAt: Date | null;
  /** The posts outside the set an approved set to go live when approved waits for, as the CMS last checked; empty when none. */
  waits: LinkWait[];
  appliedAt: Date | null; appliedRevision: number | null; withdrawnAt: Date | null;
  members: SetMember[];
};

/** A member's contract result inside its set, as the review page shows it. */
export type MemberCheck = {
  problems: string[];
  /** The posts outside the set it links to that go live later, which the set waits for once approved. */
  waits: LinkWait[];
  /** The members it links to, by post id. */
  links: string[];
  rendition: { heading: string; html: string; toc: Array<{ id: string; text: string }>; readingMinutes: number; titleImage: { src: string; srcset: string; sizes: string; width: number; height: number; alt: string } | null } | null;
};

type Row = typeof changeSets.$inferSelect & { members: Array<typeof changeSetMembers.$inferSelect> };

function compose(row: Row, loaded: Post[], proposals: Map<string, PostFields>): ChangeSet {
  const byId = new Map(loaded.map((post) => [post.id, post]));
  const members = [...row.members]
    .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.postId.localeCompare(b.postId))
    .map((member) => {
      const post = byId.get(member.postId)!;
      return { post, kind: memberKind(post), proposed: post.proposal ? proposals.get(post.id) ?? null : null, addedBy: member.addedBy, addedAt: member.addedAt };
    });
  const hash = setHash(row.publishAt, members.map(({ post }) => ({
    id: post.id, status: post.status, contentHash: post.contentHash, proposal: post.proposal && { contentHash: post.proposal.contentHash, current: post.proposal.current },
  })));
  // An applied set went live as approved; its posts may change since, as any live post does.
  const current = row.state === "applied" || row.approvedHash === hash;
  const outdated = members.some((member) => member.kind === "proposal" && !member.post.proposal!.current);
  return {
    id: row.id, title: row.title, note: row.note, createdBy: row.createdBy, createdAt: row.createdAt, publishAt: row.publishAt,
    status: row.state !== "open" ? row.state : outdated ? "outdated" : current ? "approved" : "open",
    hash,
    approval: row.approvedHash && row.approvedBy && row.approvedAt ? { approvedBy: row.approvedBy, approvedAt: row.approvedAt, current } : null,
    refusal: row.refusedAt ? { code: row.refusalCode ?? "refused", message: row.refusalMessage ?? "", problems: row.refusalProblems ?? [], at: row.refusedAt } : null,
    failedAt: row.failedAt,
    waits: row.state === "open" && row.approvedHash && current ? loadedWaits(row.waits) : [],
    appliedAt: row.appliedAt, appliedRevision: row.appliedRevision, withdrawnAt: row.withdrawnAt,
    members,
  };
}

async function composeAll(db: Executor, rows: Row[]) {
  const ids = [...new Set(rows.flatMap((row) => row.members.map((member) => member.postId)))];
  const loaded = await loadPosts(db, ids);
  const proposals = ids.length ? await db.select({ postId: postProposals.postId, fields: postProposals.fields }).from(postProposals).where(inArray(postProposals.postId, ids)) : [];
  const fields = new Map(proposals.map((row) => [row.postId, postFields.parse(row.fields)]));
  return rows.map((row) => compose(row, loaded, fields));
}

async function loadSet(db: Executor, id: string) {
  const row = await db.query.changeSets.findFirst({ where: eq(changeSets.id, id), with: { members: true } });
  if (!row) throw new PostError(404, "not_found", "No change set with this id.");
  return (await composeAll(db, [row]))[0]!;
}

export const getSet = loadSet;

/** Sets, newest first; with a status, only those (open includes approved and outdated sets that wait). */
export async function listSets(db: Database, filter: { state?: "open" | "applied" | "withdrawn" } = {}) {
  const rows = await db.query.changeSets.findMany({
    where: filter.state ? eq(changeSets.state, filter.state) : undefined,
    with: { members: true },
    orderBy: [desc(changeSets.createdAt), desc(changeSets.id)],
  });
  return composeAll(db, rows);
}

/** A member's fields as it goes live: a draft's own, a live post's proposed update. */
const goingLiveFields = (member: SetMember) => (member.kind === "proposal" && member.proposed ? member.proposed : editableFields(member.post));
const coPublishedOf = (set: ChangeSet): CoPublished => set.members.filter((member) => member.kind !== "missing").map(goingLiveFields)
  .map(({ lang, slug, author }) => ({ lang, slug, author }));
/** When the set goes live: at its time, or now when it has none or the time has passed. */
const goLiveAt = (set: Pick<ChangeSet, "publishAt">, now = new Date()) => (set.publishAt && set.publishAt > now ? set.publishAt : "now" as const);
/** How problems of a member are named among the set's. */
const named = (member: SetMember) => (problem: string) => `${member.post.lang}/${member.post.slug}: ${problem}`;

/** What keeps the set as a whole from going live: no members, a live member without or behind its proposal, a keyword two members target. */
function setProblems(set: ChangeSet) {
  const problems: string[] = [];
  if (!set.members.length) problems.push("The set has no posts yet.");
  for (const member of set.members) {
    if (member.kind === "missing") problems.push(named(member)("is live without a proposed update; propose one into the set (hush-cms posts push <file> --set), or remove it"));
    else if (member.kind === "proposal" && !member.post.proposal!.current) problems.push(named(member)("the live post changed after this update was proposed; push the update again"));
  }
  const keywords = new Map<string, string[]>();
  for (const member of set.members.filter((item) => item.kind !== "missing")) {
    const { lang, keyword, slug } = goingLiveFields(member);
    const key = `${lang}\n${keyword.toLowerCase().trim()}`;
    if (keyword.trim()) keywords.set(key, [...keywords.get(key) ?? [], slug]);
  }
  for (const [key, slugs] of keywords) if (slugs.length > 1) problems.push(`keyword "${key.split("\n")[1]}" is targeted by ${slugs.join(" and ")}`);
  return problems;
}

/**
 * Checks every member against the article contract inside its set, as it
 * would go live at the set's time, and renders it for the review (also when
 * something is refused, as the preview does). Saves nothing but image renditions.
 */
export async function checkSet(cms: Cms, set: ChangeSet, now = new Date()) {
  const liveAt = goLiveAt(set, now);
  const coPublished = coPublishedOf(set);
  const memberPaths = new Map(set.members.map((member) => {
    const { lang, slug } = goingLiveFields(member);
    return [blogPath(lang as BlogLanguage, slug), member.post.id];
  }));
  const checks = new Map<string, MemberCheck>();
  const problems = setProblems(set);
  const waits: LinkWait[] = [];
  for (const member of set.members) {
    const fields = goingLiveFields(member);
    const links = [...new Set(linkedSitePaths(fields.markdown).map((path) => memberPaths.get(path)).filter((id): id is string => Boolean(id) && id !== member.post.id))];
    if (member.kind === "missing") {
      checks.set(member.post.id, { problems: ["is live without a proposed update"], waits: [], links, rendition: null });
      continue;
    }
    // A scheduled post's update goes live no earlier than the post itself.
    const own = member.post.status === "scheduled" ? member.post.publishedAt! : "now" as const;
    const at = own === "now" ? liveAt : liveAt === "now" || own > liveAt ? own : liveAt;
    const result = await checkPost(cms, member.post.id, fields, member.post.publishedAt ?? (liveAt === "now" ? now : liveAt), now, { liveAt: at, coPublished, linkedPlans: waitsFor(at), now });
    await writeRenditions(cms, result.post.images);
    const { heading, html, toc, readingMinutes, titleImage } = result.post;
    checks.set(member.post.id, { problems: result.problems, waits: result.waits, links, rendition: { heading, html, toc, readingMinutes, titleImage: titleImage ?? null } });
    problems.push(...result.problems.map(named(member)));
    waits.push(...result.waits);
  }
  return { problems, waits: mergeWaits(waits), members: checks };
}

/** Prepares every member's going live now, with publishing's and applying's checks; refuses with every member's problems at once. */
async function prepareSet(cms: Cms, set: ChangeSet, now = new Date()) {
  const problems = setProblems(set);
  const coPublished = coPublishedOf(set);
  const going: GoingLive[] = [];
  for (const member of set.members.filter((item) => item.kind !== "missing")) {
    try {
      going.push(await prepareGoingLive(cms, member.post, coPublished, now));
    } catch (error) {
      if (!(error instanceof PostError)) throw error;
      problems.push(...(error.problems.length ? error.problems : [error.message]).map(named(member)));
    }
  }
  if (problems.length) throw new PostError(422, "contract_failed", "A post of the set does not meet the article contract; nothing went live.", problems);
  return going;
}

const notOpen = (set: ChangeSet) => new PostError(409, "not_open", `This change set is ${set.status}; it no longer changes.`);
const requireOpen = (set: ChangeSet) => { if (set.status === "applied" || set.status === "withdrawn") throw notOpen(set); };
/** An agent changes or withdraws only the sets it created, as it discards only its own proposals. */
const requireCreator = (actor: Actor, set: { createdBy: string }) => {
  if (isAgent(actor) && set.createdBy !== actor.name) throw new PostError(403, "owner_only", "Only the owner or the agent that created the set changes or withdraws it.");
};
const changedSinceReview = () => new PostError(409, "changed_since_review", "The set changed after you reviewed it; review it again before approving.");
const outdated = () => new PostError(409, "outdated", "A live post of the set changed after its update was proposed; the agent pushes the update again before the set can go live.");

/**
 * Locks a set's member posts (by id, the order every writer takes) and then the
 * set, and reads it as it is now. A member added meanwhile changes its hash, so
 * whatever compares the hash refuses.
 */
async function lockSet(tx: Transaction, id: string) {
  const ids = (await tx.select({ postId: changeSetMembers.postId }).from(changeSetMembers).where(eq(changeSetMembers.setId, id))).map((row) => row.postId);
  if (ids.length) await tx.select({ id: posts.id }).from(posts).where(inArray(posts.id, ids)).orderBy(asc(posts.id)).for("update");
  await tx.select({ id: changeSets.id }).from(changeSets).where(eq(changeSets.id, id)).for("update");
  return loadSet(tx, id);
}

/** A refusal the set keeps: not waiting, and not a race with a writer at this moment, which is tried again. */
const recorded = (error: PostError) => error.code !== "waiting" && error.code !== "changed";

/** Records why the set is refused, keeping when its refusals began (the scheduler's grace counts from then). */
async function recordRefusal(db: Executor, id: string, refusal: PostError, now = new Date()) {
  await db.update(changeSets).set({ refusalCode: refusal.code, refusalMessage: refusal.message, refusalProblems: refusal.problems, refusedAt: sql`coalesce(${changeSets.refusedAt}, ${now.toISOString()}::timestamptz)` })
    .where(and(eq(changeSets.id, id), eq(changeSets.state, "open")));
}

/**
 * Refuses (409 waiting) a set going live now while posts outside it that it links to go live
 * later, keeping what it waits for; the scheduler then applies it once they are live. A set that
 * waited before and now meets a problem (a linked post taken back) is refused, which the
 * caller records. A refused set that waits again is no longer refused; the owner trying a
 * failed set again that now waits restarts it: its approval counts from now
 * (requireWaitBound), and the scheduler takes it up again.
 */
async function requireNoWaits(cms: Cms, set: ChangeSet, actor: Actor, now: Date) {
  const { problems, waits } = await checkSet(cms, set, now);
  if (problems.length) throw new PostError(422, "contract_failed", "A post of the set does not meet the article contract; nothing went live.", problems);
  if (!waits.length) return;
  const unchanged = !set.refusal && JSON.stringify(storedWaits(waits)) === JSON.stringify(storedWaits(set.waits));
  if (!unchanged) {
    await cms.db.update(changeSets).set({
      waits: storedWaits(waits), refusalCode: null, refusalMessage: null, refusalProblems: null, refusedAt: null, failedAt: null,
      ...(set.failedAt ? { approvedBy: actor.name, approvedAt: now } : {}),
    }).where(and(eq(changeSets.id, set.id), eq(changeSets.state, "open")));
  }
  throw new PostError(409, "waiting", `The set goes live once the posts it links to are live: ${waits.map(describeWait).join("; ")}.`);
}

/** Puts the prepared set live in the caller's transaction: applied first, so changing its members lapses nothing, then every member and one site revision. */
async function applyInTransaction(tx: Transaction, actor: Actor, set: ChangeSet, going: GoingLive[]) {
  await tx.update(changeSets).set({ state: "applied", appliedAt: new Date(), refusalCode: null, refusalMessage: null, refusalProblems: null, refusedAt: null, failedAt: null, waits: null })
    .where(eq(changeSets.id, set.id));
  const revision = await writeTogether(tx, actor, going);
  await tx.update(changeSets).set({ appliedRevision: revision }).where(eq(changeSets.id, set.id));
  await recordAudit(tx, actor, "set.applied", { setId: set.id, setHash: set.hash, subject: set.title });
}

export async function createSet(db: Database, input: { title: string; note: string; publishAt: Date | null }, actor: Actor) {
  if (input.publishAt && input.publishAt.getTime() <= Date.now()) throw new PostError(422, "not_in_future", "Plan a time in the future, or plan to go live when approved.");
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(changeSets).values({ title: input.title.trim(), note: input.note.trim(), publishAt: input.publishAt, createdBy: actor.name }).returning();
    await recordAudit(tx, actor, "set.created", { setId: row!.id, setHash: setHash(row!.publishAt, []), subject: row!.title });
    return loadSet(tx, row!.id);
  });
}

/**
 * Adds a post to a set in the caller's transaction, under the post's lock and
 * then the set's: a draft, or a live post with its proposed update. A post is
 * in at most one open set, and a draft with a go-live plan of its own joins
 * none (a set has one time). Adding a member again changes nothing.
 */
async function joinSet(tx: Transaction, id: string, postId: string, actor: Actor) {
  await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, postId)).for("update");
  const [post] = await loadPosts(tx, [postId]);
  if (!post) throw new PostError(404, "not_found", "No post with this id.");
  const [set] = await tx.select().from(changeSets).where(eq(changeSets.id, id)).for("update");
  if (!set) throw new PostError(404, "not_found", "No change set with this id.");
  if (set.state !== "open") throw new PostError(409, "not_open", `This change set is ${set.state}; it no longer changes.`);
  requireCreator(actor, set);
  if (post.changeSet?.id === id) return;
  if (post.changeSet) throw new PostError(409, "in_other_set", `This post is already in the change set "${post.changeSet.title}"; a post is in one open set at a time.`);
  if (memberKind(post) === "missing") {
    throw new PostError(422, "no_proposal", "This post is live: a set takes its proposed update. Push the update into the set (hush-cms posts push <file> --set <id>).");
  }
  if (post.goLivePlan) {
    throw new PostError(409, "has_go_live_plan", "This draft has a go-live plan of its own, and a set has one time for all its posts. Clear the plan (hush-cms posts plan <post> --clear) first.");
  }
  await tx.insert(changeSetMembers).values({ setId: id, postId, addedBy: actor.name });
  // The set approves its proposal now: an approval of the update on its own no longer applies it.
  await tx.update(postProposals).set(noApproval).where(eq(postProposals.postId, postId));
  await recordAudit(tx, actor, "set.member_added", { setId: id, postId, setHash: await currentSetHash(tx, id), subject: post.title.trim() || post.slug });
  await noteSetChanges(tx, [id], actor);
}

export async function addMember(db: Database, id: string, postId: string, actor: Actor) {
  return db.transaction(async (tx) => {
    await joinSet(tx, id, postId, actor);
    return loadSet(tx, id);
  });
}

/** Takes a post out of a set; the post stays as it is, a draft or a live post with its proposed update. */
export async function removeMember(db: Database, id: string, postId: string, actor: Actor) {
  return db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, postId)).for("update");
    const [set] = await tx.select().from(changeSets).where(eq(changeSets.id, id)).for("update");
    if (!set) throw new PostError(404, "not_found", "No change set with this id.");
    if (set.state !== "open") throw new PostError(409, "not_open", `This change set is ${set.state}; it no longer changes.`);
    requireCreator(actor, set);
    const [removed] = await tx.delete(changeSetMembers).where(and(eq(changeSetMembers.setId, id), eq(changeSetMembers.postId, postId))).returning();
    if (!removed) throw new PostError(404, "not_member", "This post is not in the set.");
    const [post] = await loadPosts(tx, [postId]);
    await recordAudit(tx, actor, "set.member_removed", { setId: id, postId, setHash: await currentSetHash(tx, id), subject: post ? post.title.trim() || post.slug : postId });
    await noteSetChanges(tx, [id], actor);
    return loadSet(tx, id);
  });
}

/**
 * Proposes an update to a live post as a member of a set: checked with the
 * set's members counted as live at the set's time, so it may link to a new
 * article of the set, and added to the set in the proposal's transaction.
 */
export async function proposeInSet(cms: Cms, id: string, postId: string, patch: PostPatch, note: string, actor: Actor) {
  const set = await loadSet(cms.db, id);
  requireOpen(set);
  requireCreator(actor, set);
  const [post] = await loadPosts(cms.db, [postId]);
  if (!post) throw new PostError(404, "not_found", "No post with this id.");
  const fields = postFields.parse({ ...editableFields(post), ...patch });
  const coPublished = [...coPublishedOf({ ...set, members: set.members.filter((member) => member.post.id !== postId) }), { lang: fields.lang, slug: fields.slug, author: fields.author }];
  return proposeUpdate(cms, postId, patch, note, actor, { coPublished, liveAt: goLiveAt(set), join: (tx) => joinSet(tx, id, postId, actor) });
}

/** Withdraws a set: the owner, or the agent that created it. Its drafts and proposals stay as they are, outside any set. */
export async function withdrawSet(db: Database, id: string, actor: Actor) {
  return db.transaction(async (tx) => {
    const set = await lockSet(tx, id);
    requireOpen(set);
    requireCreator(actor, set);
    await tx.update(changeSets).set({ state: "withdrawn", withdrawnAt: new Date() }).where(eq(changeSets.id, id));
    await recordAudit(tx, actor, "set.withdrawn", { setId: id, setHash: set.hash, subject: set.title });
    return loadSet(tx, id);
  });
}

/**
 * The owner approves a set as reviewed: `reviewedHash` is the hash they saw, so
 * a change made meanwhile is refused (409 changed_since_review). A set with any
 * member problem is refused (422) and nothing is stored. The approval carries
 * out the set's plan: a set to go live now (or whose time has passed) is applied
 * in the same transaction; one with a time waits for the scheduler, as does
 * one to go live now that links to posts outside it going live later (it keeps
 * what it waits for). When applying is refused, the approval stands and the
 * set says why.
 */
export async function approveSet(cms: Cms, id: string, reviewedHash: string, actor: Actor) {
  if (isAgent(actor)) throw new PostError(403, "owner_only", "Only the owner approves a change set, in the admin.");
  const seen = await loadSet(cms.db, id);
  requireOpen(seen);
  if (seen.hash !== reviewedHash) throw changedSinceReview();
  if (seen.status === "outdated") throw outdated();
  const { problems, waits } = await checkSet(cms, seen);
  if (problems.length) throw new PostError(422, "contract_failed", "The set does not meet the article contract; it cannot be approved.", problems);
  let going: GoingLive[] | undefined;
  let refusal: PostError | undefined;
  if (goLiveAt(seen) === "now" && !waits.length) {
    try {
      going = await prepareSet(cms, seen);
    } catch (error) {
      if (!(error instanceof PostError)) throw error;
      refusal = error;
    }
  }
  return cms.db.transaction(async (tx) => {
    const set = await lockSet(tx, id);
    requireOpen(set);
    if (set.hash !== reviewedHash) throw changedSinceReview();
    await tx.update(changeSets).set({
      approvedHash: set.hash, approvedBy: actor.name, approvedAt: new Date(), approvalLapsedAt: null,
      refusalCode: null, refusalMessage: null, refusalProblems: null, refusedAt: null, failedAt: null,
      waits: waits.length ? storedWaits(waits) : null,
    }).where(eq(changeSets.id, id));
    await recordAudit(tx, actor, "set.approved", { setId: id, setHash: set.hash, subject: set.title });
    if (going) {
      try {
        // In a savepoint: a refusal undoes going live, never the approval.
        await tx.transaction((inner) => applyInTransaction(inner, actor, set, going));
      } catch (error) {
        if (!(error instanceof PostError)) throw error;
        refusal = error;
      }
    }
    if (refusal) await recordRefusal(tx, id, refusal);
    return loadSet(tx, id);
  });
}

/**
 * Applies an approved set now: the owner (a set refused before, or ahead of its
 * time), or the scheduler when it is due. The approval must cover the set as it
 * is (409 approval_required, approval_lapsed), every member pass its final
 * check, or nothing changes and the refusal is kept on the set. A set that
 * still waits for posts outside it is refused with 409 waiting, which keeps
 * what it waits for, not a refusal; so is a race with a writer (409 changed).
 */
export async function applySet(cms: Cms, id: string, actor: Actor, now = new Date()) {
  if (isAgent(actor)) throw new PostError(403, "owner_only", "Only the owner applies a change set, in the admin.");
  const seen = await loadSet(cms.db, id);
  requireOpen(seen);
  if (!seen.approval) throw new PostError(409, "approval_required", "The owner has not approved this set; approve it in the admin first.");
  if (!seen.approval.current) throw new PostError(409, "approval_lapsed", "The set changed after the owner approved it; review and approve it again.");
  if (seen.status === "outdated") throw outdated();
  let going: GoingLive[];
  try {
    if (goLiveAt(seen, now) === "now") await requireNoWaits(cms, seen, actor, now);
    going = await prepareSet(cms, seen, now);
  } catch (error) {
    if (error instanceof PostError && recorded(error)) await recordRefusal(cms.db, id, error, now);
    throw error;
  }
  const { set, refusal } = await cms.db.transaction(async (tx) => {
    const locked = await lockSet(tx, id);
    requireOpen(locked);
    if (locked.status !== "approved") throw new PostError(409, "approval_lapsed", "The set changed after the owner approved it; review and approve it again.");
    if (locked.hash !== seen.hash) throw new PostError(409, "changed", "The set changed meanwhile; try again.");
    try {
      await tx.transaction((inner) => applyInTransaction(inner, actor, locked, going));
      return { set: await loadSet(tx, id), refusal: undefined };
    } catch (error) {
      if (!(error instanceof PostError) || !recorded(error)) throw error;
      await recordRefusal(tx, id, error, now);
      return { set: locked, refusal: error };
    }
  });
  if (refusal) throw refusal;
  return set;
}

/**
 * The scheduler's part, on the round's clock (`now`, the database's): applies
 * every approved set whose time has come, as applySet does, and every approved
 * set to go live when approved that waits for posts outside it, once they are
 * live. A set whose approval lapsed waits for the owner. One refused (a linked
 * post taken back, a member refused) keeps why and is tried again; once its
 * refusals have lasted refusalGraceMinutes (posts/service.ts), or it waited too
 * long for an undated draft (requireWaitBound), it fails: not tried again until
 * the owner tries it again or approves it again. `refused` lists the refused
 * ones (`first` when this run began the refusals), `failed` only those this run
 * failed; `held` the races it tries again.
 */
export async function applyDueSets(cms: Cms, now = new Date()) {
  const due = await cms.db.select({ id: changeSets.id }).from(changeSets)
    .where(and(eq(changeSets.state, "open"), isNotNull(changeSets.approvedHash), isNull(changeSets.failedAt), or(
      and(isNotNull(changeSets.publishAt), lte(changeSets.publishAt, now)),
      and(isNull(changeSets.publishAt), isNotNull(changeSets.waits)),
    )));
  const applied: ChangeSet[] = [];
  const waiting: Array<{ id: string; title: string; waits: LinkWait[] }> = [];
  const refused: Array<{ id: string; title: string; first: boolean } & Refused> = [];
  const failed: Array<{ id: string; title: string } & Refused> = [];
  const held: Array<{ id: string; title: string; code: string; message: string; problems: string[] }> = [];
  const scheduler = systemActor("scheduler");
  for (const { id } of due) {
    const set = await loadSet(cms.db, id);
    if (set.status !== "approved" || set.failedAt || !set.approval) continue;
    const approvedAt = set.approval.approvedAt;
    try {
      applied.push(await applySet(cms, id, scheduler, now));
    } catch (error) {
      if (!(error instanceof PostError)) throw error;
      let refusal = error;
      if (error.code === "waiting") {
        const { waits } = await loadSet(cms.db, id);
        try {
          requireWaitBound(waits, approvedAt, now);
          waiting.push({ id, title: set.title, waits });
          continue;
        } catch (expired) {
          if (!(expired instanceof PostError)) throw expired;
          refusal = expired;
          await recordRefusal(cms.db, id, expired, now);
        }
      }
      const item = { id, title: set.title, code: refusal.code, message: refusal.message, problems: refusal.problems, approvedAt };
      const kind = refusalKind(refusal.code, ["not_open", "approval_lapsed", "approval_required", "outdated", "not_found"]);
      if (kind === "retry") held.push(item);
      if (kind !== "refused") continue;
      const since = (await loadSet(cms.db, id)).refusal?.at;
      if (!since) continue;
      if (!failsNow(refusal.code, since, now)) {
        refused.push({ ...item, first: since.getTime() === now.getTime() });
        continue;
      }
      const marked = await cms.db.update(changeSets).set({ failedAt: now })
        .where(and(eq(changeSets.id, id), eq(changeSets.state, "open"), isNull(changeSets.failedAt), sameMillisecond(changeSets.approvedAt, approvedAt)))
        .returning({ id: changeSets.id });
      if (marked.length) failed.push(item);
    }
  }
  return { applied, waiting, refused, failed, held };
}
