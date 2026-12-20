// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A breakdown as a list: each row's bar fills behind its label, to scale
// with the largest row, and its numbers sit on the right. The bar is only a
// picture of the numbers beside it; a hidden or "<5" count draws no bar.
import type { ReactNode } from "react";
import type { Shown } from "@/lib/api";
import { cn } from "@/lib/utils";

/** How far a row's bar reaches: its count against the largest count shown, 0 when the count is not a number. */
export function fillOf(value: Shown | undefined, max: number) {
  return typeof value === "number" && max > 0 ? Math.max(0.01, Math.min(1, value / max)) : 0;
}

export const maxOf = (values: Array<Shown | undefined>) => Math.max(0, ...values.map((value) => (typeof value === "number" ? value : 0)));

export function BarListHeader({ label, columns }: { label: string; columns: Array<{ label: string; className?: string }> }) {
  return (
    <div className="flex items-center justify-between gap-3 pb-1.5 text-xs font-medium text-muted-foreground" aria-hidden>
      <span>{label}</span>
      <span className="flex items-center gap-3">{columns.map((column) => <span key={column.label} className={cn("text-right", column.className)}>{column.label}</span>)}</span>
    </div>
  );
}

export function BarRow({ fill, label, children, className, ...props }: { fill: number; label: ReactNode; children?: ReactNode; className?: string } & Record<`data-${string}`, string | undefined>) {
  return (
    <li className={cn("group flex items-center justify-between gap-3 rounded-md text-sm", className)} {...props}>
      <span className="relative flex h-9 min-w-0 flex-1 items-center">
        <span aria-hidden className="absolute inset-y-0 left-0 rounded-md bg-row-fill transition-[width] duration-500" style={{ width: `${fill * 100}%` }} />
        <span className="relative min-w-0 truncate px-2.5">{label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3">{children}</span>
    </li>
  );
}

/** A row's number: tabular, right-aligned in a fixed column so the rows line up. */
export const Value = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn("tabular w-12 text-right font-medium", className)}>{children}</span>
);
