// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useListPosts, type Post } from "@/api/cms.generated";

export type ProposedPost = Post & { proposal: NonNullable<Post["proposal"]> };

/**
 * What waits for the owner's yes, from the posts list the sidebar and Posts already load:
 * drafts an agent wrote that the owner has not approved as they are now, or approved but
 * whose go-live plan the CMS could not carry out, and updates agents propose to live
 * posts. Oldest first: the queue order.
 */
export function useReviewQueue() {
  const posts = useListPosts();
  const data = posts.data?.data;
  const all = data && "posts" in data ? data.posts : [];
  const drafts = all
    .filter((post) => post.status === "draft" && post.lastEditedBy?.startsWith("token:") && (!post.approval?.current || Boolean(post.goLivePlan?.refusal)))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const updates = all
    .filter((post): post is ProposedPost => Boolean(post.proposal))
    .sort((a, b) => a.proposal.proposedAt.localeCompare(b.proposal.proposedAt));
  return { drafts, updates, count: drafts.length + updates.length, isPending: posts.isPending, isError: posts.isError };
}
