// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One KPI on its own page: the number and its change, every day of the
// period with the period before dashed over it, the annotations, what it
// counts and its limits.
import { Block } from "@/components/block";
import { TrendChart } from "@/components/charts";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Dashboard } from "@/lib/api";
import { formatChange, formatCounted, formatDay, formatShown, formatWindow } from "@/lib/format";
import { basisOn, daysText, latestCountedDay, metrics, sourceDays, type MetricId } from "@/lib/metrics";

export function MetricPage({ id, dashboard, compare }: { id: MetricId; dashboard: Dashboard; compare: boolean }) {
  const metric = metrics.find((item) => item.id === id)!;
  const kpi = dashboard.kpis[id];
  const change = formatChange(kpi.change);
  const days = sourceDays(dashboard, metric.source);
  const latest = metric.latestDay ? latestCountedDay(kpi) : null;
  const rows = kpi.days.map((day, index) => ({ date: day.date, value: day.value, "previous:value": kpi.previousDays[index]?.value ?? null, previousDate: kpi.previousDays[index]?.date }));
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-2">
        <h1 className="text-[22px] leading-8 font-semibold tracking-tight">{metric.title}</h1>
        <p className="text-sm text-muted-foreground">{metric.counts}</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-2">
          <span className="tabular text-[40px] leading-none font-semibold tracking-tight">{formatShown(kpi.value)}</span>
          {metric.unit && kpi.value !== null && <span className="text-muted-foreground">{metric.unit}</span>}
          {latest && kpi.value !== null && (
            <span className="border-l pl-3 text-muted-foreground" data-latest-day>
              Latest day, {formatDay(latest.date)}: <span className="tabular font-semibold text-foreground">{formatShown(latest.value)}</span>
            </span>
          )}
          {change && <TrendBadge direction={change.direction} value={change.percent ? `${change.delta} · ${change.percent}` : change.delta} />}
          {kpi.previous !== null && <span className="text-sm text-muted-foreground">vs {formatShown(kpi.previous)} {kpi.previousWindow ? `from ${formatWindow(kpi.previousWindow)}` : "before"}</span>}
          {kpi.value !== null && kpi.previous === null && kpi.noComparison && <span className="text-sm text-muted-foreground" data-no-comparison>{kpi.noComparison}</span>}
        </div>
      </header>
      <Block id="metric" title="Per day" description={formatCounted(kpi.window, kpi.period, daysText(days, kpi.window))} empty={kpi.value === null && !kpi.days.length ? kpi.missing : null} limits={metric.limits} more={metric.more}>
        <TrendChart label={`${metric.title} per day`} rows={rows} compare={compare && kpi.previousWindow !== null} annotations={dashboard.annotations} height={320} dayBasis={(date) => basisOn(days, date)}
          series={[{ key: "value", label: metric.title, color: "var(--series-1)", kind: "area", dashed: true }]} />
      </Block>
    </div>
  );
}
