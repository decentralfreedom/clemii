// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A KPI tile: what it counts, the number first, then the change to the
// period before and that period's number, a small trend, and the days it
// covers. The whole tile opens the metric's own page.
import { ArrowUpRight } from "lucide-react";
import { Sparkline } from "@/components/charts";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Kpi } from "@/lib/api";
import { formatChange, formatShown, formatWindow } from "@/lib/format";
import { AppLink } from "@/lib/router";

export function KpiTile({ id, title, kpi, unit, dayBasis, href, compare }: {
  id: string; title: string; kpi: Kpi; unit?: string; dayBasis: string; href: string; compare: boolean;
}) {
  const change = formatChange(kpi.change);
  const hasNumber = kpi.value !== null;
  return (
    <AppLink
      href={href}
      data-kpi={id}
      aria-label={`${title}: ${hasNumber ? `${formatShown(kpi.value)}${unit ? ` ${unit}` : ""}` : "no number"}. Open its page.`}
      className="group flex min-w-0 flex-col rounded-xl border bg-card p-4 text-left transition-colors hover:border-border-strong focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden"
    >
      <span className="flex items-center justify-between gap-2 text-sm font-medium text-muted-foreground">
        {title}
        <ArrowUpRight aria-hidden className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </span>
      {hasNumber ? (
        <>
          <span className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="tabular text-[28px] leading-none font-semibold tracking-tight">{formatShown(kpi.value)}</span>
            {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
          </span>
          <span className="mt-2 flex min-h-[22px] flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            {change && <TrendBadge direction={change.direction} value={change.percent ? `${change.delta} · ${change.percent}` : change.delta} />}
            <span>{kpi.previous === null ? "no previous period yet" : `vs ${formatShown(kpi.previous)} before`}</span>
          </span>
          <span className="mt-3"><Sparkline days={kpi.days} previousDays={kpi.previousDays} compare={compare} /></span>
        </>
      ) : (
        <span className="mt-2 flex flex-1 flex-col">
          <span className="tabular text-[28px] leading-none font-semibold text-muted-foreground/60">–</span>
          <span className="mt-2 text-sm text-muted-foreground" role="status">{kpi.missing}</span>
        </span>
      )}
      <span className="mt-auto pt-3 text-xs text-muted-foreground">{kpi.window ? `${formatWindow(kpi.window)}, ${dayBasis}` : dayBasis}</span>
    </AppLink>
  );
}
