// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useListPosts, useListSets, type ChangeSet, type Post } from "@/api/cms.generated";

export type ProposedPost = Post & { proposal: NonNullable<Post["proposal"]> };

/** An update that waits for the owner: one not approved yet, or approved but refused going live (not one approved and waiting for its linked posts). */
export const updateWaits = (post: ProposedPost) => !post.proposal.approval || Boolean(post.proposal.approval.refusal);

/** A change set that waits for the owner: to be reviewed, approved again, or approved but refused going live. */
export const setWaits = (set: ChangeSet) => set.status === "open" || set.status === "outdated" || (set.status === "approved" && Boolean(set.refusal));

/**
 * What waits for the owner's yes, from the posts list the sidebar and Posts already load,
 * and the open change sets: drafts an agent wrote that the owner has not approved as they
 * are now, or approved but whose go-live plan the CMS could not carry out, updates agents
 * propose to live posts, and change sets. A post in a set waits only with its set, which
 * the owner approves as one. Oldest first: the queue order. `sets` also holds approved
 * sets waiting for their time or for the posts they link to, and `updates` approved
 * updates waiting for theirs, which the count leaves out.
 */
export function useReviewQueue() {
  const posts = useListPosts();
  const openSets = useListSets({ state: "open" });
  const data = posts.data?.data;
  const all = data && "posts" in data ? data.posts.filter((post) => !post.changeSet) : [];
  const setData = openSets.data?.data;
  const sets = [...(setData && "sets" in setData ? setData.sets : [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const drafts = all
    .filter((post) => post.status === "draft" && post.lastEditedBy?.startsWith("token:") && (!post.approval?.current || Boolean(post.goLivePlan?.refusal)))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const updates = all
    .filter((post): post is ProposedPost => Boolean(post.proposal))
    .sort((a, b) => a.proposal.proposedAt.localeCompare(b.proposal.proposedAt));
  return {
    drafts, updates, sets,
    count: drafts.length + updates.filter(updateWaits).length + sets.filter(setWaits).length,
    isPending: posts.isPending || openSets.isPending, isError: posts.isError || openSets.isError,
  };
}
