// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useListPosts, type Post } from "@/api/cms.generated";

export type ProposedPost = Post & { proposal: NonNullable<Post["proposal"]> };

/** The live posts with an update waiting, oldest proposal first: the queue order. From the posts list the sidebar and Posts already load. */
export function useProposals() {
  const posts = useListPosts();
  const data = posts.data?.data;
  const waiting = (data && "posts" in data ? data.posts : [])
    .filter((post): post is ProposedPost => Boolean(post.proposal))
    .sort((a, b) => a.proposal.proposedAt.localeCompare(b.proposal.proposedAt));
  return { waiting, isPending: posts.isPending, isError: posts.isError };
}
