// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One proposed update, reviewed as a code review is: who proposed it and why,
// each changed field and every changed line with the changed words marked,
// and the article as readers would see it. Accepting asks once more; the CMS
// then applies exactly the version reviewed, and refuses when the live post
// changed since the proposal. Readers see it with the next site build. An
// update linking to posts not live yet is approved instead and waits for them
// (review/waits.tsx): the CMS applies it once they are live.
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Bot, CalendarClock, Check, CircleAlert, ExternalLink, RotateCw, Sparkles, TriangleAlert, User, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  applyProposal, discardProposal, getGetPostQueryKey, getGetProposalQueryKey, getListPostsQueryKey, previewPost, useGetPost, useGetProposal,
  type Post, type Preview, type Proposal,
} from "@/api/cms.generated";
import { CmsError } from "@/api/fetcher";
import { sessionQuery } from "@/api/session";
import { ArticlePreview } from "@/components/article-preview";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { articleUrl } from "@/lib/article-url";
import { ago, proposer } from "@/review/proposer";
import { FieldDiff, TextDiff, diffRows } from "@/review/text-diff";
import { WaitList } from "@/review/waits";

export const Route = createFileRoute("/_app/review/$id")({ component: ReviewUpdate });

/** The fields a proposal can change besides the article text, as the owner reads them. */
const labels: Array<[keyof Proposal["fields"], string]> = [
  ["title", "Meta title"], ["description", "Excerpt and meta description"], ["keyword", "Keyword"], ["secondaryKeywords", "Secondary keywords"],
  ["image", "Title image"], ["imageAlt", "Image alt text"], ["type", "Type"], ["cluster", "Cluster"], ["author", "Author"],
];
const shown = (value: unknown) => (Array.isArray(value) ? value.join(", ") : String(value ?? ""));
const reason = (failure: unknown) => (failure instanceof CmsError ? [failure.message, ...failure.problems].join(" ") : "Something went wrong.");
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

function ReviewUpdate() {
  const { id } = Route.useParams();
  const post = useGetPost(id);
  const proposal = useGetProposal(id, { query: { retry: false } });
  const live = post.data?.data as Post | undefined;
  const proposed = proposal.data?.data as Proposal | undefined;
  if (post.isPending || proposal.isPending) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>;
  if (!live || !proposed) return <NothingToReview />;
  return <Review post={live} proposal={proposed} />;
}

function NothingToReview() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-24 text-center">
      <p className="text-md font-medium">This update is no longer waiting</p>
      <p className="max-w-xs text-sm text-text-secondary">It was accepted or discarded, or a newer one replaced it.</p>
      <Button asChild variant="outline"><Link to="/review">Back to Review</Link></Button>
    </div>
  );
}

function Review({ post, proposal }: { post: Post; proposal: Proposal }) {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState<"" | "apply" | "discard">("");
  const [error, setError] = useState("");
  const who = proposer(proposal.proposedBy, session.login);
  const heading = post.rendition?.heading ?? post.title;
  const fields = labels.filter(([key]) => shown(proposal.fields[key]) !== shown(post[key]));
  const text = diffRows(post.markdown, proposal.fields.markdown);
  const stale = !proposal.current;
  const approval = proposal.approval;
  // The CMS stopped trying an approved update that cannot go live as approved: the owner approves it again or discards it.
  const failed = Boolean(approval?.failedAt);
  // Accepting an update that links to posts not live yet approves it; it goes live after them.
  const waits = approval ? [] : proposal.waits;
  const preview = useQuery({
    queryKey: ["review-preview", post.id, proposal.contentHash],
    queryFn: async () => (await previewPost(post.id, proposal.fields)).data as Preview,
    staleTime: Infinity,
  });

  const settle = async (message: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListPostsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getGetPostQueryKey(post.id) }),
      queryClient.removeQueries({ queryKey: getGetProposalQueryKey(post.id) }),
    ]);
    toast.success(message);
    await navigate({ to: "/review" });
  };
  const apply = async () => {
    setWorking("apply");
    setError("");
    try {
      const result = (await applyProposal(post.id, { contentHash: proposal.contentHash })).data as Post;
      setConfirming(false);
      await settle(result.proposal?.approval
        ? `${failed ? "Approved again" : "Approved"} the update to “${heading}”. It goes live once the posts it links to are live.`
        : `Updated “${heading}”. Readers see it with the next site build.`);
    } catch (failure) {
      setConfirming(false);
      setError(reason(failure));
    } finally {
      setWorking("");
    }
  };
  const discard = async () => {
    setWorking("discard");
    setError("");
    try {
      await discardProposal(post.id);
      await settle(`Discarded the update to “${heading}”.`);
    } catch (failure) {
      setError(reason(failure));
    } finally {
      setWorking("");
    }
  };

  const actions = (
    <>
      <Button variant="outline" disabled={Boolean(working)} onClick={() => void discard()}><X />{working === "discard" ? "Discarding…" : "Discard"}</Button>
      {failed
        ? <Button disabled={Boolean(working) || stale} onClick={() => setConfirming(true)}><RotateCw />Approve again</Button>
        : approval
        ? <span className="flex h-(--control-height) items-center gap-1.5 px-2.5 text-sm font-medium text-state-success"><Check className="size-4" />Approved</span>
        : <Button disabled={Boolean(working) || stale} onClick={() => setConfirming(true)}><Check />{waits.length ? "Approve update" : "Accept update"}</Button>}
    </>
  );
  const Icon = who.agent ? Bot : User;

  return (
    <div className="mx-auto w-full max-w-[920px] px-(--page-gutter) pb-32 sidebar:pb-16">
      <header className="sticky top-0 z-40 -mx-(--page-gutter) flex items-center justify-between gap-4 bg-background/85 px-(--page-gutter) py-4 backdrop-blur-md">
        <Button asChild variant="ghost" size="sm" className="-ml-2 text-text-secondary">
          <Link to="/review"><ArrowLeft />Review</Link>
        </Button>
        <div className="hidden items-center gap-2 sidebar:flex">{actions}</div>
      </header>

      <section className="flex flex-col gap-3 pt-4 pb-8">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-purple"><Sparkles className="size-4" />Proposed update</span>
        <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance">{heading}</h1>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-secondary">
          {post.status === "scheduled"
            ? <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-orange" aria-hidden />Scheduled for {day(post.publishedAt!)}</span>
            : <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-green" aria-hidden />Live since {day(post.publishedAt!)}</span>}
          {post.lang === "de" && <span>- Deutsch</span>}
          {post.status === "published" && <a href={articleUrl(post.lang, post.slug)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-text-secondary underline-offset-4 hover:text-foreground hover:underline">
            View live<ExternalLink className="size-3.5" />
          </a>}
        </p>
      </section>

      <figure className="rounded-xl border border-purple/20 bg-purple-50/60 p-4 dark:border-purple/30 dark:bg-purple-950/20 sm:p-5">
        <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="flex size-7 items-center justify-center rounded-full bg-purple/15 text-purple" aria-hidden><Icon className="size-4" /></span>
          <span className="font-semibold">{who.name}</span>
          {who.device && <span className="text-text-secondary">on {who.device}</span>}
          <span className="text-text-secondary">- {ago(proposal.proposedAt)}</span>
        </figcaption>
        <p className="mt-3 text-md leading-relaxed text-foreground" data-testid="proposal-note">{proposal.note}</p>
        <p className="mt-3 flex flex-wrap gap-x-3 text-sm text-text-secondary" data-testid="proposal-stats">
          {fields.length > 0 && <span>{fields.length} {fields.length === 1 ? "detail" : "details"} changed</span>}
          {(text.added > 0 || text.removed > 0) && (
            <span>
              <span className="font-medium text-green-700 dark:text-green-400">+{text.added}</span>{" "}
              <span className="font-medium text-red-700 dark:text-red-400">−{text.removed}</span> {text.added + text.removed === 2 && text.added === 1 ? "line" : "lines"} in the article
            </span>
          )}
        </p>
      </figure>

      {stale && (
        <Alert variant="destructive" className="mt-6">
          <TriangleAlert />
          <AlertTitle>The live post changed after this was proposed</AlertTitle>
          <AlertDescription>Accepting would overwrite that change, so it is blocked. Discard this update and ask the agent for a new one.</AlertDescription>
        </Alert>
      )}
      {approval && (approval.refusal ? (
        <Alert variant="destructive" className="mt-6" data-testid="proposal-refusal">
          <CircleAlert />
          <AlertTitle>{failed ? "Failed: it could not go live as approved" : "Approved, but it cannot go live yet"}</AlertTitle>
          <AlertDescription>
            <p>{approval.refusal.message} Readers still see the post as it is. {failed
              ? "The CMS stopped trying: fix the cause, then approve it again, or discard it."
              : "The CMS tries again every minute for 30 minutes (a post moved to another time comes back), then stops."}</p>
            {approval.refusal.problems.length > 0 && <ul className="mt-1 list-disc pl-4">{approval.refusal.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
          </AlertDescription>
        </Alert>
      ) : (
        <Alert className="mt-6 *:[svg]:text-green" data-testid="proposal-approved">
          <CalendarClock />
          <AlertTitle>Approved, goes live once the posts it links to are live</AlertTitle>
          <AlertDescription>
            <WaitList waits={proposal.waits} />
            <p className="mt-1">Until then readers see the post as it is. Discard it to stop it; a newer update from the agent needs your approval again.</p>
          </AlertDescription>
        </Alert>
      ))}
      {waits.length > 0 && !stale && (
        <Alert className="mt-6" data-testid="proposal-waits">
          <CalendarClock />
          <AlertTitle>Links to posts that are not live yet</AlertTitle>
          <AlertDescription>
            <WaitList waits={waits} />
            <p className="mt-1">You can approve it now: it goes live as soon as the last of them is live, never before.</p>
          </AlertDescription>
        </Alert>
      )}
      {error && <p role="alert" className="mt-6 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p>}

      <Tabs defaultValue="changes" variant="underline" className="mt-8">
        <TabsList>
          <TabsTrigger value="changes">Changes</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>
        <TabsContent value="changes" className="flex flex-col gap-8 pt-6">
          {fields.length > 0 && (
            <section aria-label="Details" className="flex flex-col gap-3">
              <h2 className="text-sm font-semibold">Details</h2>
              {fields.map(([key, label]) => <FieldDiff key={key} label={label} before={shown(post[key])} after={shown(proposal.fields[key])} />)}
            </section>
          )}
          <section aria-label="Article" className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold">Article</h2>
            {text.added || text.removed
              ? <TextDiff before={post.markdown} after={proposal.fields.markdown} label="Article changes" />
              : <p className="text-sm text-text-secondary">The article text stays as it is.</p>}
          </section>
        </TabsContent>
        <TabsContent value="preview" className="pt-6">
          <p className="mb-3 text-sm text-text-secondary">The article as readers will see it once you accept.</p>
          {/* The preview renders also when the update would be refused; accepting then says why. */}
          {(preview.data?.problems.length ?? 0) > 0 && (
            <Alert variant="destructive" className="mb-4">
              <TriangleAlert />
              <AlertTitle>Not ready to go live</AlertTitle>
              <AlertDescription><ul className="mt-1 list-disc pl-4">{preview.data!.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></AlertDescription>
            </Alert>
          )}
          {preview.data?.rendition ? (
            <ArticlePreview
              heading={preview.data.rendition.heading} lead={proposal.fields.description} html={preview.data.rendition.html} lang={post.lang as "en" | "de"}
              titleImage={preview.data.rendition.titleImage}
              className="h-[70vh] w-full rounded-lg border border-border"
            />
          ) : (
            <p className="py-16 text-center text-sm text-muted-foreground">{preview.isError ? reason(preview.error) : preview.data ? preview.data.problems.join(" ") : "Loading the preview…"}</p>
          )}
        </TabsContent>
      </Tabs>

      {/* On phones the actions stay in reach above the navigation bar. */}
      <div className="fixed inset-x-0 bottom-(--mobile-navbar-height) z-40 flex gap-2 border-t border-border bg-background/90 px-4 py-3 backdrop-blur-md sidebar:hidden [&>button]:flex-1">
        {actions}
      </div>

      <AlertDialog open={confirming} onOpenChange={(open) => { if (!working) setConfirming(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{failed ? "Approve the update again?" : waits.length ? "Approve the update?" : "Update the live post?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {failed
                ? <>The CMS checks it again now: &ldquo;{heading}&rdquo; takes this update at once if every post it links to is live, waits for those still going live, or says why it still cannot.</>
                : waits.length
                ? <>&ldquo;{heading}&rdquo; takes this update as soon as the posts it links to are live, and that day becomes its last update date. Until then readers see the post as it is.</>
                : <>&ldquo;{heading}&rdquo; takes this update, and today becomes its last update date. Readers see it with the next site build, within about 20 minutes.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(working)}>Cancel</AlertDialogCancel>
            <Button disabled={Boolean(working)} onClick={() => void apply()}>
              {working === "apply" ? (failed || waits.length ? "Approving…" : "Updating…") : failed ? "Yes, approve again" : waits.length ? "Yes, approve" : "Yes, update"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
