// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A live post with an update waiting says so above its title and leads to the
// review (routes/_app/review.$id.tsx), where only the owner's yes applies it.
// A post in a change set says so instead and leads to the set's review
// (routes/_app/sets.$id.tsx): it goes live only with the set.
import { Link } from "@tanstack/react-router";
import { ArrowRight, Layers, Sparkles } from "lucide-react";
import type { Post } from "@/api/cms.generated";
import { Button } from "@/components/ui/button";
import { waitLine } from "@/review/waits";

const banner = "mb-8 flex flex-col gap-3 rounded-xl border border-purple/20 bg-purple-50/60 px-4 py-3 text-sm sm:flex-row sm:items-center dark:border-purple/30 dark:bg-purple-950/20";

export function PostProposal({ post }: { post: Post }) {
  if (post.changeSet) {
    return (
      <div data-testid="set-banner" className={banner}>
        <Layers className="hidden size-4 shrink-0 text-purple sm:block" aria-hidden />
        <p className="min-w-0 flex-1">
          <span className="font-medium">{post.status === "draft" ? "This draft" : "An update to this post"} is part of the change set &ldquo;{post.changeSet.title}&rdquo;.</span>{" "}
          <span className="text-text-secondary">It goes live with the set, once you approve the set as a whole.</span>
        </p>
        <Button asChild size="sm" variant="outline" className="shrink-0 self-start bg-background sm:self-auto">
          <Link to="/sets/$id" params={{ id: post.changeSet.id }}>Review set<ArrowRight /></Link>
        </Button>
      </div>
    );
  }
  if (!post.proposal) return null;
  const { approval } = post.proposal;
  return (
    <div data-testid="proposal-banner" className={banner}>
      <Sparkles className="hidden size-4 shrink-0 text-purple sm:block" aria-hidden />
      {approval ? (
        <p className="min-w-0 flex-1">
          <span className="font-medium">{approval.failedAt ? "An update you approved could not go live, and the CMS stopped trying." : approval.refusal ? "An update you approved cannot go live yet; the CMS keeps trying for 30 minutes." : "You approved an update to this post: it goes live once the posts it links to are live."}</span>{" "}
          <span className="text-text-secondary">{approval.refusal ? approval.refusal.problems[0] ?? approval.refusal.message : waitLine(post.proposal.waits)}</span>
        </p>
      ) : (
        <p className="min-w-0 flex-1">
          <span className="font-medium">An update to this {post.status === "scheduled" ? "scheduled" : "live"} post is waiting for your review.</span>{" "}
          <span className="text-text-secondary">Readers see nothing of it until you accept.</span>
        </p>
      )}
      <Button asChild size="sm" variant="outline" className="shrink-0 self-start bg-background sm:self-auto">
        <Link to="/review/$id" params={{ id: post.id }}>{approval?.failedAt ? "Review again" : approval ? "Open update" : "Review update"}<ArrowRight /></Link>
      </Button>
    </div>
  );
}
