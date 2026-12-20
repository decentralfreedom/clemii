// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One panel of the dashboard: a title, its content or why there is none yet.
// Its days, its limits and the detail behind them are in the info popover by
// the title, so the page shows numbers and shapes and never grows or shifts.
// Each panel has an address (#id), so a link can open the page at it.
import type { ReactNode } from "react";
import { InfoPopover } from "@/components/info";
import { cn } from "@/lib/utils";

export const panelClass = "rounded-xl bg-panel shadow-xs ring-1 ring-panel-ring";

export function Block({ id, title, description, limits, more, empty, actions, children, className }: {
  id: string; title: string;
  /** The days it covers, in words. */
  description?: ReactNode; limits: ReactNode; more?: ReactNode; empty?: string | null; actions?: ReactNode; children?: ReactNode; className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn("flex min-w-0 scroll-mt-20 flex-col", panelClass, className)} data-block={id}>
      <header className="flex min-h-14 items-center justify-between gap-3 px-5 pt-3">
        <div className="flex min-w-0 items-center gap-1">
          <h2 id={`${id}-title`} className="truncate text-[15px] leading-6 font-semibold tracking-tight">{title}</h2>
          <InfoPopover label={`About ${title}`}>
            <p className="text-sm font-medium text-foreground">{title}</p>
            {description && <p data-days><strong>Days.</strong> {description}</p>}
            <p data-limits><strong>Limits.</strong> {limits}</p>
            {more && <p>{more}</p>}
          </InfoPopover>
        </div>
        {actions}
      </header>
      <div className="flex min-w-0 flex-1 flex-col px-5 pt-2 pb-5">{empty ? <EmptyState message={empty} /> : children}</div>
    </section>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-36 flex-1 flex-col items-center justify-center gap-2 px-6 py-8 text-center" role="status">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5 text-muted-foreground/70" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M4 19h16M7 15v-3M12 15V8M17 15v-5" /></svg>
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
    </div>
  );
}
