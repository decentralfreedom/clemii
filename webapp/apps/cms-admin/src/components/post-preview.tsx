// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The post as its readers will get it, full screen, as Ghost's preview
// (apps/admin/src/editor/preview, fullscreen-dialog.tsx): a header with the
// title, Desktop and Mobile, Close and Publish, and the rendered article below
// it, in a phone frame on Mobile. As in Ghost, the article always renders: what
// the article contract still refuses is listed above it, and so are links to
// posts not live yet, which hold back going live but not approval (the post
// goes live once they are live by then). For a draft, the owner approves what they see here
// for an agent to schedule or publish (clemii's own step; Ghost has no agents).
// When the draft carries a go-live plan, Approve says what happens and carries
// it out (go-live-plan.tsx); a plan the CMS could not carry out says why here.
import { CalendarClock, Check, Clock, Laptop, Send, Smartphone } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { GoLivePlan, Preview } from "@/api/cms.generated";
import { ApproveControl, planAuthor, planWords, plannedTime } from "@/components/go-live-plan";
import { ArticlePreview } from "@/components/article-preview";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FullscreenDialog } from "@/components/fullscreen-dialog";
import { DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadingIndicator } from "@/components/ui/loading-indicator";
import { PreviewChrome } from "@/components/ui/preview-chrome";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** The CMS's rendering, or what it answered when it could not render the post. */
export type PreviewState = Preview | { problems: string[]; pending: Preview["pending"]; rendition: null };

export function PostPreview({ open, onOpenChange, preview, problems, lang, lead, approval, publish }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The CMS's rendering, or null while it is on its way. */
  preview: PreviewState | null;
  problems: string[];
  lang: "en" | "de";
  /** The excerpt, shown as the article's lead as on clemii.com. */
  lead: string;
  /** The owner's approval of a draft for agents: whether it covers the post as it is, or lapsed since, and the draft's go-live plan. */
  approval?: {
    current: boolean; lapsed: boolean; busy: boolean; plan: GoLivePlan; login: string;
    onApprove: (withPlan: boolean) => void; onChangePlan: () => void;
  };
  /** The Publish button, for a draft. */
  publish?: ReactNode;
}) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const rendition = preview?.rendition;
  const pending = preview?.pending ?? [];
  const plan = approval?.plan ?? null;
  const refusal = plan?.refusal ?? null;
  // The plan as a note above the article while it waits for the owner's approval.
  const planNote = plan && approval && !approval.current ? {
    icon: plannedTime(plan) ? <CalendarClock /> : <Send />,
    title: planWords(plan).sentence,
    description: `Planned by ${planAuthor(plan, approval.login)}. Change it, or approve without it, from the arrow beside Approve.`,
  } : null;
  const article = rendition && <ArticlePreview heading={rendition.heading} lead={lead} html={rendition.html} lang={lang} titleImage={rendition.titleImage} className="size-full border-0" />;

  return (
    <FullscreenDialog open={open} onOpenChange={onOpenChange} title="Preview" header={
        <DialogHeader className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border-default p-4 md:grid-cols-[minmax(max-content,1fr)_minmax(0,max-content)_minmax(max-content,1fr)]">
          {/* Below 380px the buttons need the room; the title still names the dialog. */}
          <DialogTitle className="min-w-0 truncate text-lg max-[379px]:sr-only">Preview</DialogTitle>
          <ToggleGroup
            className="hidden shrink-0 justify-self-center sidebar:flex" shape="pill" type="single" value={device}
            onValueChange={(value) => { if (value === "desktop" || value === "mobile") setDevice(value); }}
          >
            <ToggleGroupItem aria-label="Desktop" value="desktop"><Laptop /></ToggleGroupItem>
            <ToggleGroupItem aria-label="Mobile" value="mobile"><Smartphone /></ToggleGroupItem>
          </ToggleGroup>
          <div className="flex items-center gap-2 justify-self-end">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
            {approval && (approval.current ? (
              <span className="flex h-(--control-height) items-center gap-1.5 px-2.5 text-sm font-medium text-state-success"><Check className="size-4" />Approved</span>
            ) : (
              <ApproveControl
                plan={approval.plan} lapsed={approval.lapsed} busy={approval.busy} disabled={problems.length > 0}
                onApprove={approval.onApprove} onChangePlan={approval.onChangePlan}
              />
            ))}
            {/* With a plan, Approve is the way live; Publish stays in the editor. */}
            {!(approval?.plan && !approval.current) && publish}
          </div>
        </DialogHeader>
      }>
        <div className={cn("flex min-h-0 flex-col overflow-auto", device === "mobile" ? "items-center bg-muted p-6" : "bg-surface-panel")}>
          {(problems.length > 0 || pending.length > 0 || refusal || planNote) && (
            <div className={cn("w-full", device === "desktop" && "px-4 pt-4")}>
              {refusal && (
                <Alert variant="destructive" className="mx-auto mb-4 max-w-[740px] bg-background" data-testid="plan-refusal">
                  <AlertTitle>Approved, but it could not go live</AlertTitle>
                  <AlertDescription>
                    <p>{refusal.message}</p>
                    {refusal.problems.length > 0 && <ul className="mt-1 list-disc pl-4">{refusal.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
                  </AlertDescription>
                </Alert>
              )}
              {planNote && !refusal && (
                <Alert className="mx-auto mb-4 max-w-[740px] bg-background" data-testid="plan-note">
                  {planNote.icon}
                  <AlertTitle>{planNote.title}</AlertTitle>
                  <AlertDescription>{planNote.description}</AlertDescription>
                </Alert>
              )}
              {problems.length > 0 && (
                <Alert variant="destructive" className="mx-auto mb-4 max-w-[740px] bg-background">
                  <AlertTitle>Not ready to publish</AlertTitle>
                  <AlertDescription><ul className="mt-1 list-disc pl-4">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></AlertDescription>
                </Alert>
              )}
              {pending.length > 0 && (
                <Alert className="mx-auto mb-4 max-w-[740px] bg-background" data-testid="pending-links">
                  <Clock />
                  <AlertTitle>Goes live once the posts it links to are live</AlertTitle>
                  <AlertDescription>
                    <ul className="mt-1 list-disc pl-4">{pending.map((link) => <li key={link.link}>{link.message}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}
          {!preview ? (
            <div role="status" aria-label="Preparing preview" className="flex grow items-center justify-center"><LoadingIndicator size="lg" /></div>
          ) : !article ? (
            <p className="m-auto max-w-sm p-6 text-center text-base text-muted-foreground">The preview could not be rendered.</p>
          ) : device === "mobile" ? (
            <PreviewChrome device="mobile" className="max-w-full shrink-0">{article}</PreviewChrome>
          ) : (
            <div className="min-h-0 grow">{article}</div>
          )}
        </div>
    </FullscreenDialog>
  );
}
