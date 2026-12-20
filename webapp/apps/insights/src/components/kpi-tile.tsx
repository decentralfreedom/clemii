// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A KPI tile: its name, the number first, then the change against the period
// before when the two compare like for like, and a small trend. What it
// counts, its days and its limits wait behind the info button, so the tile
// stays calm. The whole tile opens the metric's own page.
import { ChevronRight } from "lucide-react";
import { Sparkline } from "@/components/charts";
import { InfoPopover } from "@/components/info";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Kpi, Shown } from "@/lib/api";
import { clampNote, formatChange, formatCounted, formatDay, formatShown } from "@/lib/format";
import type { metrics } from "@/lib/metrics";
import { AppLink } from "@/lib/router";
import { cn } from "@/lib/utils";

type Metric = (typeof metrics)[number];

export function KpiTile({ metric, kpi, dayBasis, latestBasis, href, compare, latest, lead }: {
  metric: Metric; kpi: Kpi;
  /** The days in words ("US Pacific days", "UTC days to 13 Dec, US Pacific from 14 Dec"). */
  dayBasis: string;
  /** The hours of the latest day, named on the tile only when it is a UTC day. */
  latestBasis?: string;
  href: string; compare: boolean;
  /** For a daily number averaged over the period: its last counted day, which the lead tile shows first. */
  latest?: { date: string; value: Shown } | null;
  /** The page's first number: larger, across two columns. */
  lead?: boolean;
}) {
  const change = formatChange(kpi.change);
  const hasNumber = kpi.value !== null;
  const clamp = clampNote(kpi.window, kpi.period);
  // The lead tile shows its latest day's number first and the average beside it; without a shown latest day, the average.
  const latestFirst = Boolean(lead && latest);
  const comparison = hasNumber && (
    <span className="flex min-h-[22px] flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
      {change && <TrendBadge direction={change.direction} value={change.percent ?? change.delta} />}
      {kpi.previous !== null
        ? <span className="tabular">vs {formatShown(kpi.previous)} prior</span>
        : <span data-no-comparison>Not compared</span>}
      {clamp && <span className="tabular" data-clamp>· {clamp}</span>}
    </span>
  );
  return (
    <div data-kpi={metric.id}
      className={cn("group relative flex min-w-0 flex-col rounded-xl border bg-card px-3 pt-3 pb-3 transition sm:px-4-[border-color,box-shadow] hover:border-border-strong hover:shadow-xs has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus-ring/25", lead && "col-span-2")}>
      <span className="flex items-start justify-between gap-1">
        <AppLink href={href} className="flex min-w-0 items-center gap-1 py-[3px] text-[13px] leading-[18px] font-medium text-muted-foreground outline-hidden after:absolute after:inset-0 after:rounded-xl">
          <span>{metric.title}</span>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 -translate-x-0.5 max-sm:hidden opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100 group-has-[a:focus-visible]:opacity-100" />
        </AppLink>
        <InfoPopover label={`About ${metric.title}`} align="end" className="-mr-1.5">
          <p className="text-sm font-medium text-foreground">{metric.title}</p>
          <p>{metric.counts}</p>
          <p><strong>Days.</strong> <span data-days>{formatCounted(kpi.window, kpi.period, dayBasis)}</span></p>
          {hasNumber && kpi.previous === null && kpi.noComparison && <p data-no-comparison-reason>{kpi.noComparison}</p>}
          {!hasNumber && kpi.missing && <p>{kpi.missing}</p>}
          <p><strong>Limits.</strong> {metric.limits}</p>
          <p>{metric.more}</p>
        </InfoPopover>
      </span>
      {hasNumber ? (
        <>
          {latestFirst ? (
            <>
              <span className="tabular mt-1 text-[40px] leading-[48px] font-semibold tracking-tight">{formatShown(latest!.value)}</span>
              <span className="text-[13px] text-muted-foreground" data-latest-day>
                Macs checked for updates on {formatDay(latest!.date)}{latestBasis === "UTC" ? " (a UTC day)" : ""}
              </span>
              <span className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2.5">
                <span className="text-[13px] text-muted-foreground" data-average>Avg. per day <span className="tabular text-base font-semibold text-foreground">{formatShown(kpi.value)}</span></span>
                {comparison}
              </span>
            </>
          ) : (
            <>
              <span className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                <span className="tabular text-[30px] leading-9 font-semibold tracking-tight">{formatShown(kpi.value)}</span>
                {metric.unit && <span className="text-[13px] text-muted-foreground">{metric.unit}</span>}
              </span>
              <span className="mt-1">{comparison}</span>
            </>
          )}
          <span className="-mx-1 mt-auto pt-3"><Sparkline days={kpi.days} previousDays={kpi.previousDays} compare={compare && kpi.previousWindow !== null} height={lead ? 48 : 40} /></span>
        </>
      ) : (
        <span className="mt-1.5 flex flex-1 flex-col">
          <span className="text-base leading-7 font-medium text-muted-foreground">No data yet</span>
          <span className="mt-0.5 text-[13px] leading-5 text-muted-foreground" role="status">{kpi.missing}</span>
        </span>
      )}
    </div>
  );
}
