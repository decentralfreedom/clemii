// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A proposed update to a live post (PRD: proposed updates). Agents never change
// what readers see; they propose, and the owner reviews here: what changed,
// field by field and line by line (so a proposal made from an older copy shows
// every line it would take back), then says yes in a confirmation. The CMS
// applies exactly the version reviewed, and refuses when the live post changed
// since the proposal; readers see it at the next site build.
import { diffLines } from "diff";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { applyProposal, discardProposal, getProposal, type Post, type Proposal } from "@/api/cms.generated";
import { CmsError } from "@/api/fetcher";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** The fields a proposal can change, as the owner reads them. */
const labels: Array<[keyof Proposal["fields"], string]> = [
  ["title", "Meta title"], ["description", "Meta description"], ["keyword", "Keyword"], ["secondaryKeywords", "Secondary keywords"],
  ["imageAlt", "Image alt text"], ["type", "Type"], ["cluster", "Cluster"], ["author", "Author"],
];
const shown = (value: unknown) => (Array.isArray(value) ? value.join(", ") : String(value ?? ""));
/** The CMS's reason, with what it refused, so a failure can be acted on. */
const message = (failure: unknown) => (failure instanceof CmsError ? [failure.message, ...failure.problems].join(" ") : "Something went wrong.");
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function PostProposal({ post, unsaved, onApplied }: {
  post: Post;
  /** The owner's own changes not yet saved: applying first would overwrite them. */
  unsaved: boolean;
  /** The live post as it is after the update. */
  onApplied: (post: Post) => void;
}) {
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  if (!post.proposal || gone) return null;
  const summary = post.proposal;

  const review = async () => {
    setError("");
    try {
      setProposal((await getProposal(post.id)).data as Proposal);
      setReviewing(true);
    } catch (failure) {
      setError(message(failure));
    }
  };
  const apply = async () => {
    if (!proposal) return;
    setWorking(true);
    setError("");
    try {
      const updated = (await applyProposal(post.id, { contentHash: proposal.contentHash })).data as Post;
      setConfirming(false);
      setReviewing(false);
      onApplied(updated);
    } catch (failure) {
      setError(message(failure));
      setConfirming(false);
    } finally {
      setWorking(false);
    }
  };
  const discard = async () => {
    setWorking(true);
    try {
      await discardProposal(post.id);
      setReviewing(false);
      setGone(true);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setWorking(false);
    }
  };

  const changedFields = proposal ? labels.filter(([key]) => shown(proposal.fields[key]) !== shown(post[key])) : [];
  const lines = proposal ? diffLines(post.markdown, proposal.fields.markdown) : [];
  const blocked = !summary.current ? "The live post changed after this update was proposed, so it can no longer be applied. Discard it and ask for a new one."
    : unsaved ? "Save or undo your own changes to this post first, so the update does not overwrite them." : "";

  return (
    <>
      <Alert className="mb-8" data-testid="proposal-banner">
        <Sparkles />
        <AlertTitle>An update to this {post.status} post is proposed</AlertTitle>
        <AlertDescription>
          <p>
            &ldquo;{summary.note}&rdquo; Proposed by {summary.proposedBy} on {when(summary.proposedAt)}. Readers see nothing of it until you apply it.
            {!summary.current && " The live post changed since, so it is outdated."}
          </p>
          <Button size="sm" className="mt-2" onClick={() => void review()}>Review update</Button>
        </AlertDescription>
      </Alert>
      {error && !reviewing && <p role="alert" className="-mt-6 mb-8 text-sm text-destructive">{error}</p>}

      <Dialog open={reviewing} onOpenChange={(open) => { if (!working) { setReviewing(open); setError(""); } }}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review the proposed update</DialogTitle>
            <DialogDescription>&ldquo;{summary.note}&rdquo; Proposed by {summary.proposedBy} on {when(summary.proposedAt)}.</DialogDescription>
          </DialogHeader>
          {changedFields.length > 0 && (
            <dl className="grid gap-3 text-sm">
              {changedFields.map(([key, label]) => (
                <div key={key}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="text-destructive line-through">{shown(post[key])}</dd>
                  <dd className="text-green-700 dark:text-green-400">{shown(proposal!.fields[key])}</dd>
                </div>
              ))}
            </dl>
          )}
          <div>
            <p className="mb-2 text-sm font-medium">Article text</p>
            <pre className="max-h-[45vh] overflow-auto rounded-md border p-3 text-xs leading-relaxed whitespace-pre-wrap" data-testid="proposal-diff">
              {lines.map((part, index) => (
                <span key={index} className={cn(part.added && "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300", part.removed && "bg-destructive/10 text-destructive line-through", !part.added && !part.removed && "text-muted-foreground")}>
                  {part.added || part.removed ? part.value : part.value.split("\n").length > 7
                    ? `${part.value.split("\n").slice(0, 2).join("\n")}\n…\n${part.value.split("\n").slice(-3).join("\n")}` : part.value}
                </span>
              ))}
            </pre>
          </div>
          {blocked && <p role="alert" className="text-sm text-destructive">{blocked}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" disabled={working} onClick={() => void discard()}>Discard update</Button>
            <Button disabled={working || Boolean(blocked)} onClick={() => setConfirming(true)}>Yes, update live post</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirming} onOpenChange={(open) => { if (!working) setConfirming(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Update the live post?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{post.title}&rdquo; takes this update and today&apos;s date as its last update. Readers see it with the next site build, within about 20 minutes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel>
            <Button disabled={working} onClick={() => void apply()}>{working ? "Updating..." : "Yes, update"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
