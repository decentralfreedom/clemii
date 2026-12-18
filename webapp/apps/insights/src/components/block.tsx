// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One block of the dashboard: a heading, what it counts and over which days,
// its content or why there is none yet, and its limits, always in words.
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

export function Block({ id, title, description, limits, empty, actions, children, className }: {
  id: string; title: string; description?: ReactNode; limits: ReactNode; empty?: string | null; actions?: ReactNode; children?: ReactNode; className?: string;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className={cn("rounded-xl border bg-card p-4 sm:p-5", className)} data-block={id}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-lg leading-tight font-semibold tracking-tight">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </header>
      {empty ? <EmptyState message={empty} /> : children}
      <p className="mt-4 flex gap-2 border-t pt-3 text-sm text-muted-foreground">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span><span className="font-medium text-foreground">Limits.</span> {limits}</span>
      </p>
    </section>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground" role="status">
      {message}
    </div>
  );
}
