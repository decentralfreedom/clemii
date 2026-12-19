// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A KPI tile: what it counts, the number first, then the change to the
// period before and that period's number, a small trend, and the days it
// covers. The whole tile opens the metric's own page.
import { ChevronRight } from "lucide-react";
import { Sparkline } from "@/components/charts";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Kpi, Shown } from "@/lib/api";
import { formatChange, formatCounted, formatDay, formatShown } from "@/lib/format";
import { AppLink } from "@/lib/router";

export function KpiTile({ id, title, kpi, unit, dayBasis, href, compare, latest }: {
  id: string; title: string; kpi: Kpi; unit?: string; dayBasis: string; href: string; compare: boolean;
  /** For a daily number averaged over the period: its last counted day. */
  latest?: { date: string; value: Shown } | null;
}) {
  const change = formatChange(kpi.change);
  const hasNumber = kpi.value !== null;
  return (
    <AppLink
      href={href}
      data-kpi={id}
      className="group flex min-w-0 flex-col rounded-xl border bg-card px-4 pt-3.5 pb-3 text-left transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-xs focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden"
    >
      <span className="flex items-center justify-between gap-2 text-[13px] font-medium text-muted-foreground">
        {title}
        <ChevronRight aria-hidden className="size-3.5 -translate-x-0.5 opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </span>
      {hasNumber ? (
        <>
          <span className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5">
            <span className="tabular text-[30px] leading-9 font-semibold tracking-tight">{formatShown(kpi.value)}</span>
            {unit && <span className="text-[13px] text-muted-foreground">{unit}</span>}
          </span>
          {latest && (
            <span className="text-[13px] text-muted-foreground" data-latest-day>
              Latest day, {formatDay(latest.date)}: <span className="tabular font-medium text-foreground">{formatShown(latest.value)}</span>
            </span>
          )}
          <span className="mt-1 flex min-h-[22px] flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
            {change && <TrendBadge direction={change.direction} value={change.percent ? `${change.delta} · ${change.percent}` : change.delta} />}
            {kpi.previous === null
              ? <span className="leading-5" data-no-comparison>{kpi.noComparison ?? "No comparison yet."}</span>
              : <span className="tabular">vs {formatShown(kpi.previous)} before</span>}
          </span>
          <span className="-mx-1 mt-3"><Sparkline days={kpi.days} previousDays={kpi.previousDays} compare={compare && kpi.previousWindow !== null} /></span>
        </>
      ) : (
        <span className="mt-1.5 flex flex-1 flex-col">
          <span className="text-[30px] leading-9 font-semibold text-muted-foreground/50">–</span>
          <span className="mt-1 text-[13px] leading-5 text-muted-foreground" role="status">{kpi.missing}</span>
        </span>
      )}
      <span className="mt-auto pt-2.5 text-xs text-balance text-muted-foreground" data-days>{formatCounted(kpi.window, kpi.period, dayBasis)}</span>
    </AppLink>
  );
}
