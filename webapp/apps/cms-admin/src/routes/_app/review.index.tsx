// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Review: everything agents wrote that waits for the owner's yes. Change sets
// (related new articles and updates, approved as one) open their own review;
// new articles open in the editor's preview, where the owner approves them for
// an agent to schedule; updates to live posts open the full review, where only
// the owner's confirmed yes puts them live. An agent never changes what readers see.
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Bot, CalendarClock, ChevronRight, CircleAlert, CircleCheck, Layers, Send, TriangleAlert, User } from "lucide-react";
import type { ReactNode } from "react";
import type { ChangeSet, Post } from "@/api/cms.generated";
import { sessionQuery } from "@/api/session";
import { planAuthor, planWords, plannedTime } from "@/components/go-live-plan";
import { atTime } from "@/components/publish-flow";
import { PostCover } from "@/components/post-cover";
import { ago, proposer } from "@/review/proposer";
import { setWaits, useReviewQueue, type ProposedPost } from "@/review/use-proposals";
import { waitLine } from "@/review/waits";

export const Route = createFileRoute("/_app/review/")({ component: ReviewInbox });

/** A change set: its posts, when it goes live, and where it stands. */
function SetRow({ set, login }: { set: ChangeSet; login: string }) {
  const who = proposer(set.createdBy, login);
  const Icon = who.agent ? Bot : User;
  const fresh = set.members.filter((member) => member.kind === "draft").length;
  const updates = set.members.length - fresh;
  const posts = [fresh && `${fresh} new ${fresh === 1 ? "article" : "articles"}`, updates && `${updates} ${updates === 1 ? "update" : "updates"}`].filter(Boolean).join(" and ") || "No posts yet";
  const at = set.publishAt && new Date(set.publishAt).getTime() > Date.now() ? new Date(set.publishAt) : null;
  const first = set.members[0]?.post;
  const state = set.status === "approved" && set.refusal
    ? <span className="flex items-start gap-1.5 font-medium text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span className="line-clamp-2">{set.failedAt ? "Failed, the CMS stopped trying" : "Approved, but it cannot go live yet"}: {set.refusal.problems[0] ?? set.refusal.message}</span></span>
    : set.status === "approved" && set.waits.length > 0
      ? <span className="flex items-start gap-1.5 font-medium text-foreground"><CalendarClock className="mt-0.5 size-3.5 shrink-0 text-green" aria-hidden /><span className="line-clamp-2">Approved, {waitLine(set.waits)}</span></span>
    : set.status === "approved"
      ? <span className="flex items-center gap-1.5 font-medium text-foreground"><CalendarClock className="size-3.5 shrink-0 text-green" aria-hidden />Approved, goes live {at ? atTime(at) : "now"}</span>
      : <span className="flex items-start gap-1.5 text-foreground">
        {at ? <CalendarClock className="mt-0.5 size-3.5 shrink-0 text-green" aria-hidden /> : <Send className="mt-0.5 size-3.5 shrink-0 text-green" aria-hidden />}
        <span className="line-clamp-2"><span className="font-medium">{posts}</span><span className="text-text-secondary"> - {at ? `go live ${atTime(at)} once you approve them` : "go live together as soon as you approve them"}</span></span>
      </span>;
  return (
    <li className="group border-b border-border-default hover:bg-table-row-hover">
      <Link
        to="/sets/$id" params={{ id: set.id }}
        className="flex items-start gap-4 px-4 py-4 no-underline focus-visible:ring-1 focus-visible:ring-focus-ring focus-visible:ring-inset"
      >
        {first
          ? <PostCover src={first.cover} fallback={first.thumbnail} className="mt-0.5 hidden aspect-[16/10] w-[80px] shrink-0 rounded-sm sm:block lg:w-[100px]" />
          : <span className="mt-0.5 hidden aspect-[16/10] w-[80px] shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground sm:flex lg:w-[100px]"><Layers className="size-5" /></span>}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-md font-semibold text-foreground">{set.title}</span>
          <span className="line-clamp-2 text-sm text-foreground/80">{set.note}</span>
          <span className="text-sm" data-testid="set-line">{state}</span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-text-secondary">
            <Icon className="size-3.5 shrink-0 text-purple" aria-hidden />
            <span className="font-medium text-purple">{who.name}</span>
            <span>proposed {ago(set.createdAt)}</span>
            {set.status === "outdated" && <span className="inline-flex items-center gap-1 font-medium text-orange"><TriangleAlert className="size-3.5" />Outdated</span>}
            {set.status === "open" && set.approval && !set.approval.current && (
              <span className="inline-flex items-center gap-1 font-medium text-orange"><TriangleAlert className="size-3.5" />Changed since you approved it</span>
            )}
          </span>
        </span>
        <span className="mt-0.5 shrink-0 text-sm font-medium text-text-secondary group-hover:text-foreground max-sm:hidden">{setWaits(set) ? "Review set" : "Open"}</span>
        <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </li>
  );
}

function ProposalRow({ post, login }: { post: ProposedPost; login: string }) {
  const who = proposer(post.proposal.proposedBy, login);
  const Icon = who.agent ? Bot : User;
  const { approval } = post.proposal;
  return (
    <li className="group border-b border-border-default hover:bg-table-row-hover">
      <Link
        to="/review/$id" params={{ id: post.id }}
        className="flex items-start gap-4 px-4 py-4 no-underline focus-visible:ring-1 focus-visible:ring-focus-ring focus-visible:ring-inset"
      >
        <PostCover src={post.cover} fallback={post.thumbnail} className="mt-0.5 hidden aspect-[16/10] w-[80px] shrink-0 rounded-sm sm:block lg:w-[100px]" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-md font-semibold text-foreground">{post.rendition?.heading ?? post.title}</span>
          <span className="line-clamp-2 text-sm text-foreground/80">{post.proposal.note}</span>
          {approval && (approval.refusal
            ? <span className="flex min-w-0 items-start gap-1.5 text-sm font-medium text-destructive" data-testid="update-line"><CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span className="line-clamp-2">{approval.failedAt ? "Failed, the CMS stopped trying" : "Approved, but it cannot go live yet"}: {approval.refusal.problems[0] ?? approval.refusal.message}</span></span>
            : <span className="flex min-w-0 items-start gap-1.5 text-sm font-medium text-foreground" data-testid="update-line"><CalendarClock className="mt-0.5 size-3.5 shrink-0 text-green" aria-hidden /><span className="line-clamp-2">Approved, {waitLine(post.proposal.waits)}</span></span>)}
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-text-secondary">
            <Icon className="size-3.5 shrink-0 text-purple" aria-hidden />
            <span className="font-medium text-purple">{who.name}</span>
            <span>proposed {ago(post.proposal.proposedAt)}</span>
            {post.lang === "de" && <span>- Deutsch</span>}
            {!post.proposal.current && (
              <span className="inline-flex items-center gap-1 font-medium text-orange"><TriangleAlert className="size-3.5" />Outdated</span>
            )}
          </span>
        </span>
        <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </li>
  );
}

/** The draft's go-live plan, as Approve will carry it out, or why the last approval could not. */
function PlanLine({ post, login }: { post: Post; login: string }) {
  const plan = post.goLivePlan;
  if (!plan) return null;
  if (plan.refusal && post.approval?.current) {
    return (
      <span className="flex min-w-0 items-start gap-1.5 text-sm font-medium text-destructive" data-testid="plan-line">
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="line-clamp-2">Approved, but it could not go live: {plan.refusal.problems[0] ?? plan.refusal.message}</span>
      </span>
    );
  }
  const Icon = plannedTime(plan) ? CalendarClock : Send;
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-sm text-foreground" data-testid="plan-line">
      <Icon className="mt-0.5 size-3.5 shrink-0 text-green" aria-hidden />
      <span className="line-clamp-2"><span className="font-medium">{planWords(plan).sentence}</span><span className="text-text-secondary"> - planned by {planAuthor(plan, login)}</span></span>
    </span>
  );
}

function DraftRow({ post, login }: { post: Post; login: string }) {
  const who = proposer(post.lastEditedBy ?? "", login);
  return (
    <li className="group border-b border-border-default hover:bg-table-row-hover">
      <Link
        to="/posts/$id" params={{ id: post.id }} search={{ review: true }}
        className="flex items-start gap-4 px-4 py-4 no-underline focus-visible:ring-1 focus-visible:ring-focus-ring focus-visible:ring-inset"
      >
        <PostCover src={post.cover} fallback={post.thumbnail} className="mt-0.5 hidden aspect-[16/10] w-[80px] shrink-0 rounded-sm sm:block lg:w-[100px]" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-md font-semibold text-foreground">{post.title}</span>
          <span className="line-clamp-2 text-sm text-foreground/80">{post.description}</span>
          <PlanLine post={post} login={login} />
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-text-secondary">
            <Bot className="size-3.5 shrink-0 text-purple" aria-hidden />
            <span className="font-medium text-purple">{who.name}</span>
            <span>wrote it, last saved {ago(post.updatedAt)}</span>
            {post.lang === "de" && <span>- Deutsch</span>}
            {post.approval && !post.approval.current && (
              <span className="inline-flex items-center gap-1 font-medium text-orange"><TriangleAlert className="size-3.5" />Changed since you approved it</span>
            )}
          </span>
        </span>
        <span className="mt-0.5 shrink-0 text-sm font-medium text-text-secondary group-hover:text-foreground max-sm:hidden">{post.approval?.current ? "Open" : "Preview and approve"}</span>
        <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </li>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="pb-8">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="mt-0.5 mb-3 text-sm text-text-secondary">{hint}</p>
      <ul aria-label={title} className="border-t border-border-default">{children}</ul>
    </section>
  );
}

function ReviewInbox() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const { drafts, updates, sets, count, isPending, isError } = useReviewQueue();
  return (
    <div className="mx-auto flex h-full w-full max-w-(--content-width) flex-col px-(--page-gutter)">
      <header className="sticky top-0 z-50 -mx-(--page-gutter) flex flex-col gap-1 bg-gradient-to-b from-background via-background/70 to-background/70 px-(--page-gutter) pt-[28px] pb-5 backdrop-blur-md">
        <h1 className="flex min-h-(--control-height) items-center text-lg font-semibold tracking-[0.1px]">Review</h1>
        <p className="text-sm text-text-secondary">What agents wrote and propose. Nothing of it goes live until you say yes.</p>
      </header>
      {isPending && <div className="flex grow items-center justify-center py-24 text-sm text-muted-foreground">Loading…</div>}
      {isError && <p className="py-24 text-center text-sm text-destructive">Error loading what waits for review</p>}
      {!isPending && !isError && count === 0 && sets.length === 0 && updates.length === 0 && (
        <div className="flex grow flex-col items-center justify-center gap-3 py-24 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted [&_svg]:size-5"><CircleCheck /></span>
          <p className="text-md font-medium">Nothing to review</p>
          <p className="max-w-xs text-sm text-text-secondary">When an agent writes an article or proposes an update to a live post, it waits here for your yes.</p>
        </div>
      )}
      {sets.length > 0 && (
        <Section title="Change sets" hint="Related new articles and updates, reviewed together. Approving a set puts all its posts live at once, never one without the others.">
          {sets.map((set) => <SetRow key={set.id} set={set} login={session.login} />)}
        </Section>
      )}
      {drafts.length > 0 && (
        <Section title="New articles to approve" hint="Approve one in its preview. With a go-live plan, approving puts it live as planned; without one, an agent may schedule or publish it as it is.">
          {drafts.map((post) => <DraftRow key={post.id} post={post} login={session.login} />)}
        </Section>
      )}
      {updates.length > 0 && (
        <Section title="Updates to review" hint="Changes to live posts. Readers see none of them until you accept; one linking to posts not live yet goes live after them.">
          {updates.map((post) => <ProposalRow key={post.id} post={post} login={session.login} />)}
        </Section>
      )}
    </div>
  );
}
