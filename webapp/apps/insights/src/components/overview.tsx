// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The top of the dashboard: the headline numbers as one row, the app's and
// the website's apart (separate counts, never linked), and under them one
// large chart of the number chosen, Active installs first. Choosing another
// number redraws the chart; each number's info holds what it counts, its days
// and why it is not compared. Clicks and installs are never one chart.
import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { panelClass } from "@/components/block";
import { TrendChart, type SeriesDef } from "@/components/charts";
import { InfoPopover } from "@/components/info";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Dashboard } from "@/lib/api";
import { clampNote, formatChange, formatCounted, formatDay, formatShown } from "@/lib/format";
import { basisOn, daysText, latestCountedDay, metrics, sourceDays, type MetricId } from "@/lib/metrics";
import { AppLink } from "@/lib/router";
import { cn } from "@/lib/utils";

const groups: Array<{ id: string; label: string; ids: MetricId[] }> = [
  { id: "app", label: "The app", ids: ["installs", "updates", "filesDelivered"] },
  { id: "website", label: "The website", ids: ["pageviews", "downloadClicks", "uniqueDownloads"] },
];

const versionLabel = (version: string) => (version === "other" ? "Other versions" : version.replace(/^0\.1\.0-alpha\./, "alpha "));

function Stat({ dashboard, id, selected, onSelect }: { dashboard: Dashboard; id: MetricId; selected: boolean; onSelect: () => void }) {
  const metric = metrics.find((item) => item.id === id)!;
  const kpi = dashboard.kpis[id];
  const days = sourceDays(dashboard, metric.source);
  const latest = metric.latestDay ? latestCountedDay(kpi) : null;
  // A daily number whose latest day is hidden shows its average, and says so; the latest day's state is in the info.
  const latestDay = metric.latestDay && kpi.window ? kpi.days.find((day) => day.date === kpi.window!.to) : undefined;
  const averageOnly = Boolean(metric.latestDay && !latest);
  const change = formatChange(kpi.change);
  const clamp = clampNote(kpi.window, kpi.period);
  const hasNumber = kpi.value !== null;
  return (
    <div className={cn("relative min-w-0", id === "installs" && "max-md:col-span-2")} data-kpi={id}>
      <button type="button" aria-pressed={selected} onClick={onSelect} disabled={!hasNumber}
        className={cn("flex h-full w-full min-w-0 flex-col items-start rounded-lg px-3 pt-2.5 pb-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden enabled:hover:bg-row-hover disabled:cursor-default",
          selected && "bg-row-hover")}>
        <span className={cn("pr-6 text-[13px] leading-5 font-medium text-muted-foreground", selected && "text-foreground")}>{metric.title}</span>
        {hasNumber ? (
          <>
            <span className="mt-1 flex items-baseline gap-1.5">
              <span className="tabular text-[28px] leading-9 font-semibold tracking-tight" data-value>{formatShown(latest ? latest.value : kpi.value)}</span>
              {averageOnly && <span className="text-xs text-muted-foreground" data-unit>avg per day</span>}
            </span>
            <span className="mt-1 flex min-h-[22px] flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {latest && <span className="tabular" data-latest-day>{formatDay(latest.date)}{basisOn(days, latest.date) === "UTC" ? " (UTC)" : ""} · avg <span className="text-foreground">{formatShown(kpi.value)}</span></span>}
              {change && <TrendBadge direction={change.direction} value={change.percent ?? change.delta} />}
              {clamp && <span className="tabular" data-clamp>{clamp}</span>}
            </span>
          </>
        ) : <span className="mt-2 text-sm text-muted-foreground" role="status">No data yet</span>}
      </button>
      <InfoPopover label={`About ${metric.title}`} align="start" className="absolute top-2 right-1.5">
        <p className="text-sm font-medium text-foreground">{metric.title}</p>
        <p>{metric.counts}</p>
        {latest && <p><strong>Shown.</strong> The latest counted day, {formatDay(latest.date)}; the average per day over the period is {formatShown(kpi.value)}.</p>}
        {averageOnly && hasNumber && latestDay && <p data-latest-reason><strong>Shown.</strong> The average per day over the days counted. The latest day, {formatDay(latestDay.date)}, is {latestDay.value === "hidden" ? "hidden, so that a count under 5 on another day cannot be worked out from the average" : "not counted"}.</p>}
        <p><strong>Days.</strong> <span data-days>{formatCounted(kpi.window, kpi.period, daysText(days, kpi.window))}</span></p>
        {hasNumber && kpi.previous !== null && <p><strong>Before.</strong> <span className="tabular">{formatShown(kpi.previous)}</span>{latest ? " a day on average" : ""} in the previous period.</p>}
        {hasNumber && kpi.previous === null && kpi.noComparison && <p data-no-comparison-reason>{kpi.noComparison}</p>}
        {!hasNumber && kpi.missing && <p>{kpi.missing}</p>}
        <p><strong>Limits.</strong> {metric.limits}</p>
        <p>{metric.more}</p>
      </InfoPopover>
    </div>
  );
}

/** A metric's daily total split by version as table rows, every day's total first, each day's hours named across the counter's switch. */
function byVersionTable(dashboard: Dashboard, data: Dashboard["installs"], kpi: Dashboard["kpis"]["installs"], totalLabel: string, comparing: boolean) {
  const basisOf = (date: string) => basisOn(dashboard.counter, date);
  const mixed = new Set(data.days.map((day) => basisOf(day.date))).size > 1;
  const previous = (date: string) => formatShown(kpi.previousDays[kpi.days.findIndex((day) => day.date === date)]?.value ?? null);
  return {
    columns: ["Day", totalLabel, ...(comparing ? [`${totalLabel}, previous period`] : []), ...data.versions.map(versionLabel)],
    rows: data.days.map((day) => ({
      label: mixed ? `${formatDay(day.date, true)} (${basisOf(day.date)})` : formatDay(day.date, true),
      cells: [formatShown(day.total), ...(comparing ? [previous(day.date)] : []), ...data.versions.map((version) => formatShown(day.byVersion[version]))],
    })),
  };
}

export function Overview({ dashboard, compare, href }: { dashboard: Dashboard; compare: boolean; href: (path: string) => string }) {
  const [selected, setSelected] = useState<MetricId>(() => (dashboard.kpis.installs.value !== null ? "installs" : "pageviews"));
  const metric = metrics.find((item) => item.id === selected)!;
  const kpi = dashboard.kpis[selected];
  const days = sourceDays(dashboard, metric.source);
  const comparing = compare && kpi.previousWindow !== null;
  const rows = kpi.days.map((day, index) => ({ date: day.date, value: day.value, "previous:value": kpi.previousDays[index]?.value ?? null, previousDate: kpi.previousDays[index]?.date }));
  const series: SeriesDef[] = [{ key: "value", label: metric.title, color: "var(--series-1)", kind: "area", dashed: true }];
  const table = selected === "installs" ? byVersionTable(dashboard, dashboard.installs, kpi, "Active installs", comparing)
    : selected === "updates" ? byVersionTable(dashboard, dashboard.updates, kpi, "Update downloads", comparing) : undefined;
  return (
    <section aria-label="Key numbers" className={cn(panelClass, "p-2 sm:p-3")} data-block="overview">
      <div className="flex flex-col md:flex-row">
        {groups.map((group, index) => {
          const ids = group.ids.filter((id) => !(metrics.find((item) => item.id === id)!.hideWhenEmpty && dashboard.kpis[id].value === null));
          return (
            <div key={group.id} role="group" aria-labelledby={`${group.id}-group`} data-group={group.id}
              className={cn("min-w-0", index ? "border-panel-ring max-md:mt-2 max-md:border-t max-md:pt-2 md:ml-3 md:border-l md:pl-3" : "", group.id === "app" ? "md:flex-[3]" : "md:flex-[2]")}>
              <h2 id={`${group.id}-group`} className="px-3 pt-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground/80 uppercase">{group.label}</h2>
              <div className={cn("grid gap-1", group.id === "app" ? "grid-cols-2 md:grid-cols-3" : "grid-cols-2")}>
                {ids.map((id) => <Stat key={id} dashboard={dashboard} id={id} selected={selected === id} onSelect={() => setSelected(id)} />)}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 px-1 pb-1 sm:px-3" id="main-chart" data-chart={selected}>
        <div className="mb-1 flex items-center justify-between gap-3">
          <h3 className="text-[13px] font-medium text-muted-foreground">{metric.title} per day</h3>
          <AppLink href={href(`/metrics/${selected}`)} className="inline-flex items-center gap-1 rounded-md text-[13px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden" aria-label={`Open ${metric.title}`}>
            Open<ArrowUpRight aria-hidden className="size-3.5" />
          </AppLink>
        </div>
        {/* A CSS fade, not Recharts' draw-in: in WebKit its clip animation kept running, repainting the page without end. */}
        <div key={selected} className="animate-in duration-300 fade-in-0">
          <TrendChart label={`${metric.title} per day`} rows={rows} series={series} compare={comparing} annotations={dashboard.annotations} height={300}
            dayBasis={(date) => basisOn(days, date)} table={table} />
        </div>
      </div>
    </section>
  );
}
