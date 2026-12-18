// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One block of the dashboard: a heading, what it counts and over which days,
// its content or why there is none yet, and its limits, always in words:
// the short version in view, the detail one click away. Each block has an
// address (#id), so a link can open the page at it.
import type { ReactNode } from "react";
import { Info, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Block({ id, title, description, limits, more, empty, actions, children, className }: {
  id: string; title: string; description?: ReactNode; limits: ReactNode; more?: ReactNode; empty?: string | null; actions?: ReactNode; children?: ReactNode; className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn("group/block flex min-w-0 scroll-mt-20 flex-col rounded-xl border bg-card", className)} data-block={id}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="flex items-center gap-1.5 text-[15px] leading-6 font-semibold tracking-tight">
            {title}
            <a href={`#${id}`} aria-label={`Link to ${title}`} title="Link to this block"
              className="rounded-sm p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover/block:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
              <Link2 aria-hidden className="size-3.5" />
            </a>
          </h2>
          {description && <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </header>
      <div className="flex min-w-0 flex-1 flex-col px-4 pt-4 sm:px-5">{empty ? <EmptyState message={empty} /> : children}</div>
      <div className="mx-4 mt-4 mb-3.5 border-t pt-3 text-[13px] leading-5 text-muted-foreground sm:mx-5">
        {more ? (
          <details className="data group/limits">
            <summary className="flex cursor-pointer gap-2 rounded-sm focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
              <Info aria-hidden className="mt-[3px] size-3.5 shrink-0" />
              <span><span className="font-medium text-foreground">Limits.</span> {limits} <span className="whitespace-nowrap text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground"><span className="group-open/limits:hidden">More</span><span className="hidden group-open/limits:inline">Less</span></span></span>
            </summary>
            <p className="mt-1.5 pl-[22px]">{more}</p>
          </details>
        ) : (
          <p className="flex gap-2">
            <Info aria-hidden className="mt-[3px] size-3.5 shrink-0" />
            <span><span className="font-medium text-foreground">Limits.</span> {limits}</span>
          </p>
        )}
      </div>
    </section>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 px-6 py-8 text-center" role="status">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5 text-muted-foreground/70" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M4 19h16M7 15v-3M12 15V8M17 15v-5" /></svg>
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
    </div>
  );
}
