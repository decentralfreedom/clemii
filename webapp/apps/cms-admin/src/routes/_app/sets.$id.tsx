// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One change set, reviewed once (PRD: change sets): what the agent proposes and
// why, when it goes live, the combined result of every check, and each post of
// the set: a new article rendered as readers will see it, an update to a live
// post as before and after with its changed fields and lines, the contract's
// result inside the set and the links between the set's posts. One button
// approves the whole set as reviewed (by its hash), which puts every post live
// together, now or at the set's time; the CMS refuses a set changed meanwhile.
// A set to go live when approved that links to posts outside it not live yet
// waits for them once approved (review/waits.tsx), and goes live after them.
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft, Bot, CalendarClock, Check, CircleAlert, CircleCheck, CornerDownRight, ExternalLink, FilePlus2, Layers, RotateCw, Send, Sparkles, TriangleAlert, User, X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  applySet, approveSet, getGetSetQueryKey, getListPostsQueryKey, getListSetsQueryKey, previewPost, useGetSet, withdrawSet,
  type ChangeSet, type ChangeSetMember, type Preview,
} from "@/api/cms.generated";
import { CmsError } from "@/api/fetcher";
import { sessionQuery } from "@/api/session";
import { ArticlePreview } from "@/components/article-preview";
import { atTime } from "@/components/publish-flow";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { articleUrl } from "@/lib/article-url";
import { cn } from "@/lib/utils";
import { ago, proposer } from "@/review/proposer";
import { FieldDiff, TextDiff, diffRows } from "@/review/text-diff";
import { WaitList, mergedWaits } from "@/review/waits";

export const Route = createFileRoute("/_app/sets/$id")({ component: SetReview });

type Fields = NonNullable<ChangeSetMember["proposal"]>;
/** The fields an update can change besides the article text, as the owner reads them (as on an update's own review). */
const labels: Array<[keyof Fields, string]> = [
  ["title", "Meta title"], ["description", "Excerpt and meta description"], ["keyword", "Keyword"], ["secondaryKeywords", "Secondary keywords"],
  ["image", "Title image"], ["imageAlt", "Image alt text"], ["type", "Type"], ["cluster", "Cluster"], ["author", "Author"],
];
const shown = (value: unknown) => (Array.isArray(value) ? value.join(", ") : String(value ?? ""));
const reason = (failure: unknown) => (failure instanceof CmsError ? [failure.message, ...failure.problems].join(" ") : "Something went wrong.");
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const shortTime = (date: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date).replace(/, (\d)/, " at $1");
/** The set's time if it has not passed: a passed time means at once, as the CMS carries it out. */
const plannedTime = (set: Pick<ChangeSet, "publishAt">) => (set.publishAt && new Date(set.publishAt).getTime() > Date.now() ? new Date(set.publishAt) : null);
const headingOf = (member: ChangeSetMember) => member.check?.rendition?.heading ?? member.post.rendition?.heading ?? member.post.title;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function SetReview() {
  const { id } = Route.useParams();
  const query = useGetSet(id, { query: { retry: false } });
  const set = query.data?.status === 200 ? query.data.data : undefined;
  if (query.isPending) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Checking the set…</div>;
  if (!set) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-24 text-center">
        <p className="text-md font-medium">No such change set</p>
        <p className="max-w-xs text-sm text-text-secondary">{query.isError ? reason(query.error) : "It may have been removed, or the link is wrong."}</p>
        <Button asChild variant="outline"><Link to="/review">Back to Review</Link></Button>
      </div>
    );
  }
  return <Review set={set} />;
}

/** What the set is now, in the owner's words. */
function statusLine(set: ChangeSet) {
  const at = plannedTime(set);
  switch (set.status) {
    case "applied": return { dot: "bg-green", text: `Live since ${day(set.appliedAt!)}` };
    case "withdrawn": return { dot: "bg-muted-foreground", text: `Withdrawn ${day(set.withdrawnAt!)}` };
    case "approved": return set.failedAt ? { dot: "bg-destructive", text: "Failed: it could not go live as approved" }
      : set.refusal ? { dot: "bg-orange", text: "Approved, but it cannot go live yet" } : { dot: "bg-green", text: at ? `Approved, goes live ${atTime(at)}` : set.waits.length ? "Approved, goes live once the posts it links to are live" : "Approved" };
    case "outdated": return { dot: "bg-orange", text: "Outdated: a live post changed after its update was proposed" };
    default: return { dot: "bg-purple", text: at ? `Goes live ${atTime(at)} once you approve it` : "Goes live as soon as you approve it" };
  }
}

function Review({ set }: { set: ChangeSet }) {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState<"" | "approve" | "apply" | "withdraw">("");
  const [error, setError] = useState("");
  const who = proposer(set.createdBy, session.login);
  const Icon = who.agent ? Bot : User;
  const at = plannedTime(set);
  const open = set.status === "open" || set.status === "outdated";
  const problems = set.problems ?? [];
  const ready = open && set.members.length > 0 && problems.length === 0;
  const lapsed = open && set.approval && !set.approval.current;
  const refused = set.status === "approved" && set.refusal;
  const fresh = set.members.filter((member) => member.kind === "draft").length;
  const updates = set.members.filter((member) => member.kind === "proposal").length;
  const titles = new Map(set.members.map((member) => [member.post.id, headingOf(member)]));
  // Posts outside the set it links to that go live later: approved, it goes live after them.
  const waits = open ? mergedWaits(set.members.map((member) => member.check?.waits ?? [])) : [];
  const waiting = !at && waits.length > 0;
  const action = at ? `Approve, goes live ${shortTime(at)}` : waiting ? "Approve, goes live after linked posts" : "Approve and publish the set";
  const status = statusLine(set);

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: getGetSetQueryKey(set.id) }),
    queryClient.invalidateQueries({ queryKey: getListSetsQueryKey() }),
    queryClient.invalidateQueries({ queryKey: getListPostsQueryKey() }),
  ]);
  const run = async (what: "approve" | "apply" | "withdraw") => {
    setWorking(what);
    setError("");
    try {
      const answer = what === "approve" ? await approveSet(set.id, { hash: set.hash }) : what === "apply" ? await applySet(set.id) : await withdrawSet(set.id);
      const result = answer.data as ChangeSet;
      setConfirming(false);
      await refresh();
      if (result.refusal && result.status === "approved") {
        setError("Approved, but the set cannot go live. Nothing of it changed; the reasons are above.");
        return;
      }
      toast.success(result.status === "applied" ? `Published ${plural(result.members.length, "post")} of “${set.title}” together. Readers see them with the next site build.`
        : result.status === "approved" ? `Approved “${set.title}”. It goes live ${result.waits.length ? "once the posts it links to are live" : result.publishAt ? atTime(new Date(result.publishAt)) : "soon"}.`
        : `Withdrew “${set.title}”. Its drafts and updates stay as they are.`);
      await navigate({ to: "/review" });
    } catch (failure) {
      setConfirming(false);
      await refresh();
      // Trying a set again whose linked posts are going live again: it waits for them, which is no failure.
      if (failure instanceof CmsError && failure.code === "waiting") {
        toast.success(`“${set.title}” waits again: it goes live once the posts it links to are live.`);
        return;
      }
      setError(reason(failure));
    } finally {
      setWorking("");
    }
  };

  const approveButton = open && (
    <Button disabled={Boolean(working) || !ready} onClick={() => setConfirming(true)} aria-label={action} title={action} data-testid="approve-set">
      {at || waiting ? <CalendarClock /> : <Send />}
      <span className="max-[379px]:hidden">{action}</span><span className="min-[380px]:hidden">Approve</span>
    </Button>
  );
  const actions = (
    <>
      {(open || set.status === "approved") && (
        <Button variant="outline" disabled={Boolean(working)} onClick={() => void run("withdraw")}><X />{working === "withdraw" ? "Withdrawing…" : "Withdraw"}</Button>
      )}
      {approveButton}
      {refused && <Button disabled={Boolean(working)} onClick={() => void run("apply")}><RotateCw />{working === "apply" ? "Trying…" : "Try again"}</Button>}
      {set.status === "approved" && !refused && <span className="flex h-(--control-height) items-center gap-1.5 px-2.5 text-sm font-medium text-state-success"><Check className="size-4" />Approved</span>}
    </>
  );

  return (
    <div className="mx-auto w-full max-w-[920px] px-(--page-gutter) pb-32 sidebar:pb-16">
      <header className="sticky top-0 z-40 -mx-(--page-gutter) flex items-center justify-between gap-4 bg-background/85 px-(--page-gutter) py-4 backdrop-blur-md">
        <Button asChild variant="ghost" size="sm" className="-ml-2 text-text-secondary">
          <Link to="/review"><ArrowLeft />Review</Link>
        </Button>
        <div className="hidden items-center gap-2 sidebar:flex">{actions}</div>
      </header>

      <section className="flex flex-col gap-3 pt-4 pb-8">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-purple"><Layers className="size-4" />Change set</span>
        <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance">{set.title}</h1>
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-text-secondary" data-testid="set-status">
          <span className="inline-flex items-center gap-1.5"><span className={cn("size-2 rounded-full", status.dot)} aria-hidden />{status.text}</span>
          <span>- {[fresh && plural(fresh, "new article"), updates && plural(updates, "update")].filter(Boolean).join(" and ") || "no posts yet"}</span>
        </p>
      </section>

      <figure className="rounded-xl border border-purple/20 bg-purple-50/60 p-4 dark:border-purple/30 dark:bg-purple-950/20 sm:p-5">
        <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="flex size-7 items-center justify-center rounded-full bg-purple/15 text-purple" aria-hidden><Icon className="size-4" /></span>
          <span className="font-semibold">{who.name}</span>
          {who.device && <span className="text-text-secondary">on {who.device}</span>}
          <span className="text-text-secondary">- {ago(set.createdAt)}</span>
        </figcaption>
        <p className="mt-3 text-md leading-relaxed text-foreground" data-testid="set-note">{set.note}</p>
      </figure>

      <div className="mt-6 flex flex-col gap-3">
        <Checks set={set} ready={ready} lapsed={Boolean(lapsed)} waits={waiting ? waits : []} />
        {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p>}
      </div>

      {set.members.length > 0 && (
        <nav aria-label="Posts in this set" className="mt-8">
          <h2 className="text-sm font-semibold">Posts in this set</h2>
          <ol className="mt-3 flex flex-col overflow-hidden rounded-lg border border-border">
            {set.members.map((member) => (
              <li key={member.post.id} className="border-b border-border last:border-b-0">
                <a href={`#member-${member.post.id}`} className="flex items-start gap-3 px-4 py-3 text-sm no-underline hover:bg-table-row-hover focus-visible:ring-1 focus-visible:ring-focus-ring focus-visible:ring-inset">
                  <CheckIcon member={member} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium text-foreground">{headingOf(member)}</span>
                    <span className="text-text-secondary">
                      {member.kind === "draft" ? "New article" : member.kind === "proposal" ? "Update to a live post" : "Live post without an update"}
                      {member.check && member.check.links.length > 0 && <> - links to {member.check.links.map((link) => titles.get(link)).join(", ")}</>}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}

      <div className="mt-8 flex flex-col gap-8">
        {set.members.map((member) => <MemberCard key={member.post.id} member={member} set={set} titles={titles} />)}
      </div>

      {/* On phones the actions stay in reach above the navigation bar. */}
      <div className="fixed inset-x-0 bottom-(--mobile-navbar-height) z-40 flex gap-2 border-t border-border bg-background/90 px-4 py-3 backdrop-blur-md empty:hidden sidebar:hidden [&>button]:flex-1">
        {actions}
      </div>

      <AlertDialog open={confirming} onOpenChange={(value) => { if (!working) setConfirming(value); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{at || waiting ? "Approve the set?" : `Publish ${plural(set.members.length, "post")} together?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {at
                ? <>Every post of &ldquo;{set.title}&rdquo; goes live together {atTime(at)}. A change to any of them before then needs your approval again.</>
                : waiting
                ? <>Every post of &ldquo;{set.title}&rdquo; goes live together as soon as the posts it links to are live, never before. A change to any of them before then needs your approval again.</>
                : <>Every post of &ldquo;{set.title}&rdquo; goes live together: new articles are published and live posts take their updates, with today as their last update date. Readers see them with the next site build, within about 20 minutes.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(working)}>Cancel</AlertDialogCancel>
            <Button disabled={Boolean(working)} onClick={() => void run("approve")}>{working === "approve" ? "Approving…" : at || waiting ? "Yes, approve" : "Yes, publish"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The combined result of every check, and what the approval is now. */
function Checks({ set, ready, lapsed, waits }: { set: ChangeSet; ready: boolean; lapsed: boolean; waits: ChangeSet["waits"] }) {
  const problems = set.problems ?? [];
  const alerts: ReactNode[] = [];
  if (set.status === "approved" && set.refusal) {
    alerts.push(
      <Alert key="refusal" variant="destructive" data-testid="set-refusal">
        <CircleAlert />
        <AlertTitle>{set.failedAt ? "Failed: it could not go live as approved" : "Approved, but it cannot go live yet"}</AlertTitle>
        <AlertDescription>
          <p>{set.refusal.message} Nothing of the set changed. {set.failedAt
            ? "The CMS stopped trying: fix the cause, then try it again, or withdraw it."
            : "The CMS tries again every minute for 30 minutes (a post moved to another time comes back), then stops."}</p>
          {set.refusal.problems.length > 0 && <ul className="mt-1 list-disc pl-4">{set.refusal.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        </AlertDescription>
      </Alert>,
    );
  }
  if (set.status === "approved" && !set.refusal && set.waits.length > 0) {
    alerts.push(
      <Alert key="approved" data-testid="set-approved" className="*:[svg]:text-green">
        <CalendarClock />
        <AlertTitle>Approved, waiting for the posts it links to</AlertTitle>
        <AlertDescription>
          <WaitList waits={set.waits} />
          <p className="mt-1">Every post goes live together as soon as the last of them is live, never before. A change to any of them before then needs your approval again.</p>
        </AlertDescription>
      </Alert>,
    );
  } else if (set.status === "approved" && !set.refusal) {
    alerts.push(
      <Alert key="approved" data-testid="set-approved" className="*:[svg]:text-green">
        <CalendarClock />
        <AlertTitle>Approved, waiting for its time</AlertTitle>
        <AlertDescription>
          Every post goes live together {set.publishAt ? atTime(new Date(set.publishAt)) : "soon"}. A change to any of them before then needs your approval again.
        </AlertDescription>
      </Alert>,
    );
  }
  if (set.status === "applied") {
    alerts.push(
      <Alert key="applied" data-testid="set-applied" className="*:[svg]:text-green">
        <CircleCheck />
        <AlertTitle>Live since {day(set.appliedAt!)}</AlertTitle>
        <AlertDescription>Every post went live together, in one site build. Later changes to them are ordinary edits and updates.</AlertDescription>
      </Alert>,
    );
  }
  if (set.status === "withdrawn") {
    alerts.push(
      <Alert key="withdrawn" data-testid="set-withdrawn">
        <X />
        <AlertTitle>Withdrawn {day(set.withdrawnAt!)}</AlertTitle>
        <AlertDescription>Nothing of it went live. Its drafts and updates stay as they are, outside any set.</AlertDescription>
      </Alert>,
    );
  }
  if (lapsed) {
    alerts.push(
      <Alert key="lapsed" data-testid="set-lapsed" className="*:[svg]:text-orange">
        <TriangleAlert />
        <AlertTitle>Changed since you approved it</AlertTitle>
        <AlertDescription>A post of the set changed, or the set's posts or time did, after your approval. Review it again and approve it once more.</AlertDescription>
      </Alert>,
    );
  }
  if (set.status === "open" || set.status === "outdated") {
    alerts.push(problems.length > 0 ? (
      <Alert key="checks" variant="destructive" data-testid="set-checks">
        <CircleAlert />
        <AlertTitle>Not ready to approve</AlertTitle>
        <AlertDescription><ul className="mt-1 list-disc pl-4">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></AlertDescription>
      </Alert>
    ) : ready ? (
      <Alert key="checks" data-testid="set-checks" className="*:[svg]:text-green">
        <CircleCheck />
        <AlertTitle>Ready to approve</AlertTitle>
        <AlertDescription>
          All {set.members.length} posts meet the article contract inside the set, with every link between them.
          {waits.length > 0 && <>
            <p className="mt-1">They link to posts outside the set that are not live yet, so the set goes live once they are:</p>
            <WaitList waits={waits} />
          </>}
        </AlertDescription>
      </Alert>
    ) : (
      <Alert key="checks" data-testid="set-checks">
        <Layers />
        <AlertTitle>No posts yet</AlertTitle>
        <AlertDescription>The agent adds its drafts and updates to the set; then it waits here for you.</AlertDescription>
      </Alert>
    ));
  }
  return <>{alerts}</>;
}

function CheckIcon({ member }: { member: ChangeSetMember }) {
  if (!member.check) return member.kind === "draft" ? <FilePlus2 className="mt-0.5 size-4 shrink-0 text-green" aria-hidden /> : <Sparkles className="mt-0.5 size-4 shrink-0 text-purple" aria-hidden />;
  return member.check.problems.length
    ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Has problems" />
    : <CircleCheck className="mt-0.5 size-4 shrink-0 text-green" aria-label="Meets the contract" />;
}

/** One post of the set: what it is, its check, its links to the others, and how it reads. */
function MemberCard({ member, set, titles }: { member: ChangeSetMember; set: ChangeSet; titles: Map<string, string> }) {
  const { post, check } = member;
  const heading = headingOf(member);
  const linkedFrom = set.members.filter((other) => other.check?.links.includes(post.id)).map((other) => other.post.id);
  const address = `/${post.lang === "de" ? "de/" : ""}blog/${post.slug}`;
  const kind = member.kind === "draft"
    ? { label: "New article", className: "bg-green/15 text-green", icon: <FilePlus2 className="size-3.5" /> }
    : member.kind === "proposal"
      ? { label: post.status === "scheduled" ? "Update to a scheduled post" : "Update to a live post", className: "bg-purple/15 text-purple", icon: <Sparkles className="size-3.5" /> }
      : { label: "Live post without an update", className: "bg-destructive/15 text-destructive", icon: <CircleAlert className="size-3.5" /> };
  const links = (ids: string[]) => ids.map((id, index) => (
    <span key={id}>{index > 0 && ", "}<a href={`#member-${id}`} className="font-medium text-foreground underline-offset-4 hover:underline">{titles.get(id)}</a></span>
  ));
  return (
    <article id={`member-${post.id}`} aria-label={heading} data-testid="set-member" className="scroll-mt-20 overflow-hidden rounded-xl border border-border">
      <div className="flex flex-col gap-2 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-secondary">
          <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", kind.className)}>{kind.icon}{kind.label}</span>
          <span className="min-w-0 truncate font-mono text-xs">{address}</span>
          {post.lang === "de" && <span>- Deutsch</span>}
          {post.status === "published" && member.kind !== "draft" && (
            <a href={articleUrl(post.lang, post.slug)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">
              View live<ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
        <h2 className="text-lg leading-snug font-semibold text-balance">{heading}</h2>
        {member.kind === "proposal" && post.proposal && (
          <p className="text-sm text-foreground/80"><span className="text-text-secondary">Why: </span>{post.proposal.note}</p>
        )}
        {check && (check.problems.length > 0 ? (
          <div className="flex items-start gap-1.5 text-sm text-destructive" data-testid="member-check">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div><p className="font-medium">Does not meet the article contract inside the set</p><ul className="mt-1 list-disc pl-4">{check.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></div>
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-sm text-foreground" data-testid="member-check"><CircleCheck className="size-4 shrink-0 text-green" aria-hidden />Meets the article contract inside the set</p>
        ))}
        {check && (check.links.length > 0 || linkedFrom.length > 0) && (
          <div className="flex flex-col gap-1 text-sm text-text-secondary" data-testid="member-links">
            {check.links.length > 0 && <p className="flex items-start gap-1.5"><CornerDownRight className="mt-0.5 size-4 shrink-0" aria-hidden /><span>Links to {links(check.links)}</span></p>}
            {linkedFrom.length > 0 && <p className="flex items-start gap-1.5"><CornerDownRight className="mt-0.5 size-4 shrink-0 -scale-x-100" aria-hidden /><span>Linked from {links(linkedFrom)}</span></p>}
          </div>
        )}
      </div>
      {member.kind === "proposal" && member.proposal ? (
        <Update member={member} fields={member.proposal} />
      ) : check?.rendition ? (
        <div className="border-t border-border">
          <ArticlePreview heading={check.rendition.heading} lead={post.description} html={check.rendition.html} lang={post.lang as "en" | "de"} titleImage={check.rendition.titleImage} className="h-[65vh] w-full" fit />
        </div>
      ) : null}
    </article>
  );
}

/** An update to a live post: its changes, and the article before and after. */
function Update({ member, fields }: { member: ChangeSetMember; fields: Fields }) {
  const { post, check } = member;
  const changed = labels.filter(([key]) => shown(fields[key]) !== shown(post[key]));
  const text = diffRows(post.markdown, fields.markdown);
  return (
    <Tabs defaultValue="changes" variant="underline" className="border-t border-border">
      <TabsList className="px-4 sm:px-5">
        <TabsTrigger value="changes">Changes</TabsTrigger>
        <TabsTrigger value="before">Before</TabsTrigger>
        <TabsTrigger value="after">After</TabsTrigger>
      </TabsList>
      <TabsContent value="changes" className="flex flex-col gap-6 p-4 sm:p-5">
        {changed.length > 0 && (
          <section aria-label="Details" className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">Details</h3>
            {changed.map(([key, label]) => <FieldDiff key={key} label={label} before={shown(post[key])} after={shown(fields[key])} />)}
          </section>
        )}
        <section aria-label="Article" className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">Article <span className="font-normal text-text-secondary">
            <span className="text-green-700 dark:text-green-400">+{text.added}</span> <span className="text-red-700 dark:text-red-400">−{text.removed}</span>
          </span></h3>
          {text.added || text.removed
            ? <TextDiff before={post.markdown} after={fields.markdown} label={`Changes to ${post.slug}`} />
            : <p className="text-sm text-text-secondary">The article text stays as it is.</p>}
        </section>
      </TabsContent>
      <TabsContent value="before" className="border-t border-border">
        <Before member={member} />
      </TabsContent>
      <TabsContent value="after" className="border-t border-border">
        {check?.rendition
          ? <ArticlePreview heading={check.rendition.heading} lead={fields.description} html={check.rendition.html} lang={post.lang as "en" | "de"} titleImage={check.rendition.titleImage} className="h-[65vh] w-full" fit />
          : <p className="py-16 text-center text-sm text-muted-foreground">The update could not be rendered.</p>}
      </TabsContent>
    </Tabs>
  );
}

/** The live post as readers see it now, rendered by the CMS when the tab opens. */
function Before({ member }: { member: ChangeSetMember }) {
  const { post } = member;
  const preview = useQuery({
    queryKey: ["set-before", post.id, post.contentHash],
    queryFn: async () => (await previewPost(post.id, {})).data as Preview,
    staleTime: Infinity,
  });
  if (!preview.data?.rendition) {
    return <p className="py-16 text-center text-sm text-muted-foreground">{preview.isError ? reason(preview.error) : "Loading the live post…"}</p>;
  }
  return (
    <ArticlePreview
      heading={preview.data.rendition.heading} lead={post.description} html={preview.data.rendition.html} lang={post.lang as "en" | "de"}
      titleImage={preview.data.rendition.titleImage} className="h-[65vh] w-full" fit
    />
  );
}
