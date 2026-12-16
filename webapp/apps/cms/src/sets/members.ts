// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What names a change set (PRD: change sets, R5): one hash over every member
// and the go-live time, in a defined order, as a post's approval names its
// content. Any change to a member, a member added or removed, or a changed
// time gives another hash, so an approval of the old one no longer holds. The
// CMS compares hashes wherever a set is approved or applied, under the members'
// row locks; nothing else decides whether an approval holds.
//
// noteSetChanges only writes the audit log's record of a lapse, once per lapse,
// from the transaction of the change that caused it. It never decides anything:
// a change it does not see (the scheduler flipping a status, a release without
// sets during a deploy) still lapses the approval, which the hash shows.
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { recordAudit } from "../audit/log";
import type { Actor } from "../auth/tokens";
import type { Database } from "../db/client";
import { changeSetMembers, changeSets, posts } from "../db/schema";
import { contentHash } from "../posts/approval";
import { editableFields } from "../posts/fields";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Transaction;

/** What the hash needs of a member: the post as it is, and its proposed update if it has one. */
export type HashedMember = {
  id: string;
  status: string;
  contentHash: string;
  proposal: { contentHash: string; current: boolean } | null;
};

/** How a member goes live: a draft is published; a live post takes its proposed update; a live post without one cannot be a member. */
export const memberKind = (post: Pick<HashedMember, "status" | "proposal">) =>
  post.status === "draft" ? "draft" as const : post.proposal ? "proposal" as const : "missing" as const;

/**
 * The set's hash: its go-live time and, by post id, each member's kind, its
 * content now and, for a live post, the proposal and whether it was made from
 * the live post as it is. An owner's change to a live member changes it too.
 */
export function setHash(publishAt: Date | null, members: ReadonlyArray<HashedMember>) {
  const entries = [...members].sort((a, b) => a.id.localeCompare(b.id)).map((post) => [
    post.id, memberKind(post), post.contentHash, post.proposal?.contentHash ?? null, post.proposal?.current ?? null,
  ]);
  return createHash("sha256").update(JSON.stringify({ publishAt: publishAt?.toISOString() ?? null, members: entries })).digest("hex");
}

/** A set's hash as the database holds it now, read with the caller's executor (inside its transaction, under its locks). */
export async function currentSetHash(db: Executor, setId: string) {
  const [set] = await db.select({ publishAt: changeSets.publishAt }).from(changeSets).where(eq(changeSets.id, setId));
  if (!set) return undefined;
  const ids = (await db.select({ postId: changeSetMembers.postId }).from(changeSetMembers).where(eq(changeSetMembers.setId, setId))).map((row) => row.postId);
  const rows = ids.length ? await db.query.posts.findMany({
    where: inArray(posts.id, ids),
    with: {
      secondaryKeywords: { columns: { keyword: true, position: true } },
      media: { columns: { name: true, sha256: true } },
      proposal: { columns: { contentHash: true, baseHash: true } },
    },
  }) : [];
  return setHash(set.publishAt, rows.map(({ secondaryKeywords, media, proposal, ...row }) => {
    const keywords = [...secondaryKeywords].sort((a, b) => a.position - b.position).map((keyword) => keyword.keyword);
    const hash = contentHash(editableFields({ ...row, secondaryKeywords: keywords }), media);
    return { id: row.id, status: row.status, contentHash: hash, proposal: proposal && { contentHash: proposal.contentHash, current: proposal.baseHash === hash } };
  }));
}

/** The open sets the posts belong to. */
export async function openSetsOf(db: Executor, postIds: string[]) {
  if (!postIds.length) return [];
  const rows = await db.selectDistinct({ id: changeSets.id }).from(changeSetMembers)
    .innerJoin(changeSets, eq(changeSets.id, changeSetMembers.setId))
    .where(and(inArray(changeSetMembers.postId, postIds), eq(changeSets.state, "open")));
  return rows.map((row) => row.id);
}

/**
 * Records in the audit log when a change left an open set's approval lapsed,
 * once, and forgets that record when a later change makes the set as approved
 * again (the hash, not this record, decides).
 */
export async function noteSetChanges(tx: Transaction, setIds: string[], actor: Actor) {
  if (!setIds.length) return;
  const approved = await tx.select({ id: changeSets.id, title: changeSets.title, approvedHash: changeSets.approvedHash, lapsedAt: changeSets.approvalLapsedAt })
    .from(changeSets).where(and(inArray(changeSets.id, setIds), eq(changeSets.state, "open"), isNotNull(changeSets.approvedHash)));
  for (const set of approved) {
    const hash = await currentSetHash(tx, set.id);
    if (hash !== set.approvedHash && !set.lapsedAt) {
      await tx.update(changeSets).set({ approvalLapsedAt: new Date() }).where(eq(changeSets.id, set.id));
      await recordAudit(tx, actor, "set.approval_lapsed", { setId: set.id, setHash: hash, subject: set.title });
    } else if (hash === set.approvedHash && set.lapsedAt) {
      await tx.update(changeSets).set({ approvalLapsedAt: null }).where(eq(changeSets.id, set.id));
    }
  }
}

/** noteSetChanges for the open sets of changed posts. */
export async function notePostChanges(tx: Transaction, postIds: string[], actor: Actor) {
  await noteSetChanges(tx, await openSetsOf(tx, postIds), actor);
}
