// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard, in the order a marketer asks: the period in short, the
// headline KPIs in two groups that are never linked (the app first, led by
// active installs, then the website) against the period before, the funnel and where it leaks,
// where downloads come from (sources, campaigns, posts), the annotations with
// their before and after, then files against installs, active installs and
// update downloads per day, and versions and update speed.
import { ArrowDown, Crown } from "lucide-react";
import { Block } from "@/components/block";
import { TrendChart, type ChartRow, type SeriesDef } from "@/components/charts";
import { KpiTile } from "@/components/kpi-tile";
import { Annotations } from "@/components/annotations";
import { Summary } from "@/components/summary";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Dashboard } from "@/lib/api";
import { countDays, formatChange, formatCounted, formatDay, formatPercent, formatRate, formatShare, formatShown, formatWindow } from "@/lib/format";
import { cn } from "@/lib/utils";
import { basisOn, counterDaysText, daysText, latestCountedDay, metrics, sourceDays, type MetricId } from "@/lib/metrics";

/** Sources take the categorical slots in the order they are stacked, so neighbours are a checked pair (index.css). */
export const sourceColors: Record<string, string> = {
  producthunt: "var(--series-1)", search: "var(--series-2)", direct: "var(--series-3)", articles: "var(--series-4)", other: "var(--series-5)", unknown: "var(--series-other)",
};
/** The part of a stacked bar whose counts are hidden (two or more, together 5 or more), so a bar still reaches its day's total. */
const hiddenSeries = (stack: string): SeriesDef => ({ key: "hidden", label: "Hidden together", color: "var(--series-hidden)", kind: "bar", stack });
const versionColor = (index: number, version: string) => (version === "other" ? "var(--series-other)" : `var(--series-${(index % 6) + 1})`);
/**
 * One colour per version in every chart: the order of Installs over time
 * (newest first), then versions only update downloads have, so a release
 * keeps its colour from installs to shares to updates.
 */
function versionColors(dashboard: Dashboard) {
  const order = [...dashboard.installs.versions, ...dashboard.updates.versions].filter((version, index, all) => version !== "other" && all.indexOf(version) === index);
  return (version: string) => versionColor(order.includes(version) ? order.indexOf(version) : order.length, version);
}
const versionLabel = (version: string) => (version === "other" ? "Other versions" : version.replace(/^0\.1\.0-alpha\./, "alpha "));

/** A block's days: the source's counted days, with when counting started inside the period and how far it lags. */
function windowText(status: Dashboard["website"]) {
  if (!status.window) return null;
  const lag = status.lagDays ? ` (ends ${status.lagDays} ${status.lagDays === 1 ? "day" : "days"} early: not counted yet)` : "";
  return `${formatCounted(status.window, status.period, daysText(status, status.window))}${lag}`;
}

const sameWindow = (a: { from: string; to: string } | null, b: { from: string; to: string } | null) => Boolean(a && b && a.from === b.from && a.to === b.to);

function ChangeCell({ change }: { change: Dashboard["sources"]["buckets"][number]["change"] }) {
  const formatted = formatChange(change);
  return formatted ? <TrendBadge direction={formatted.direction} value={formatted.percent ?? formatted.delta} /> : <span className="text-muted-foreground">–</span>;
}

export function DashboardPage({ dashboard, compare, href }: { dashboard: Dashboard; compare: boolean; href: (path: string) => string }) {
  const { website, counter } = dashboard;
  return (
    <div className="flex flex-col gap-4">
      <Summary dashboard={dashboard} />

      <section aria-label="Key numbers" className="flex flex-col gap-2.5">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <TileGroup id="app" title="The app" note="From the update server" dashboard={dashboard} ids={["installs", "updates", "filesDelivered"]} compare={compare} href={href}
            className="grid-cols-2 lg:grid-cols-4" />
          <TileGroup id="website" title="The website" note="From clemii.com" dashboard={dashboard} ids={["pageviews", "downloadClicks", "uniqueDownloads"]} compare={compare} href={href}
            className="grid-cols-2" />
        </div>
        <p className="text-[13px] text-muted-foreground" data-fact="separate">The app and the website are separate counts, not linked: a download click is not an install.</p>
        {(website.message || counter.message) && (
          <ul className="flex flex-col gap-1 text-[13px] text-muted-foreground" aria-label="Sources">
            {website.message && <li data-source="website">Website: {website.message}</li>}
            {counter.message && <li data-source="counter">App: {counter.message}</li>}
          </ul>
        )}
      </section>

      <Funnel dashboard={dashboard} />
      <Sources dashboard={dashboard} />

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Posts dashboard={dashboard} />
        <Block id="annotations" title="Annotations" description="Launches, posts and shares, marked on every chart; the download clicks before and after each."
          limits="Before and after is a comparison, not proof of cause."
          more="The same number of days on each side, from the annotation's day on (at most 7, as many as were counted), on the website's US Pacific days: the annotation's day is read as the US Pacific day of that date. Annotations are stored in the CMS; each change is in its History under the Insights token, and in Insights' log with your GitHub login.">
          <Annotations annotations={dashboard.annotations} impacts={dashboard.impacts} />
        </Block>
      </div>

      <Deliveries dashboard={dashboard} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Installs dashboard={dashboard} />
        <Updates dashboard={dashboard} />
      </div>

      <Versions dashboard={dashboard} />
    </div>
  );
}

/** One labelled group of KPI tiles; a tile not counted yet (Unique downloads) is left out, not drawn empty. */
function TileGroup({ id, title, note, dashboard, ids, compare, href, className }: {
  id: string; title: string; note: string; dashboard: Dashboard; ids: MetricId[]; compare: boolean; href: (path: string) => string; className: string;
}) {
  const shown = ids.map((metricId) => metrics.find((metric) => metric.id === metricId)!)
    .filter((metric) => !(metric.hideWhenEmpty && dashboard.kpis[metric.id].value === null));
  return (
    <div role="group" aria-labelledby={`${id}-group-title`} data-group={id} className="flex min-w-0 flex-col">
      <div className="mb-2 flex items-baseline gap-2">
        <h2 id={`${id}-group-title`} className="text-[15px] font-semibold tracking-tight">{title}</h2>
        <span className="text-[13px] text-muted-foreground">{note}</span>
      </div>
      <div className={cn("grid flex-1 gap-3", className)}>
        {shown.map((metric) => {
          const kpi = dashboard.kpis[metric.id];
          const days = sourceDays(dashboard, metric.source);
          const latest = metric.latestDay ? latestCountedDay(kpi) : undefined;
          return (
            <KpiTile key={metric.id} metric={metric} kpi={kpi} dayBasis={daysText(days, kpi.window)} href={href(`/metrics/${metric.id}`)} compare={compare}
              latest={latest} latestBasis={latest ? basisOn(days, latest.date) : undefined} lead={metric.id === "installs"} />
          );
        })}
      </div>
    </div>
  );
}

/**
 * Clicks, files and installs on one axis, but clicks only on the update
 * counter's US Pacific days: its days before the switch are UTC days, which
 * start and end at other hours than the website's.
 */
function Deliveries({ dashboard }: { dashboard: Dashboard }) {
  const { counter, deliveries } = dashboard;
  const pacific = deliveries.filter((day) => day.dayBasis === "US Pacific");
  const utc = deliveries.length - pacific.length;
  const link = <a href="#sources" className="text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground">Where downloads come from</a>;
  return (
    <Block id="deliveries" title="Downloads to installs" description={windowText(counter) ?? undefined}
      empty={counter.status !== "ok" ? counter.message : null}
      limits="Active installs are every Mac running clemii, not only new ones."
      more={`New installs cannot be told apart from Macs that were already counted, so a rise after files are downloaded is the closest sign of new ones. Download clicks, files and installs are counted on US Pacific days. ${counterDaysText(counter)} No click is drawn beside a UTC day.`}>
      {utc > 0 && (
        <p className="mb-3 text-[13px] text-muted-foreground" data-fact="clicks-elsewhere">
          {pacific.length
            ? <>Download clicks from {formatDay(pacific[0]!.date)}, the app&apos;s first US Pacific day. Every day&apos;s clicks: {link}.</>
            : <>No download clicks here: the app&apos;s days are UTC days. Every day&apos;s clicks: {link}.</>}
        </p>
      )}
      <TrendChart label={pacific.length ? "Download clicks, files downloaded and active installs" : "Files downloaded and active installs"} dayBasis={(date) => basisOn(counter, date)} annotations={dashboard.annotations}
        rows={deliveries.map((day) => ({ date: day.date, ...(pacific.length ? { clicks: day.clicks } : {}), dmg: day.dmg, installs: day.installs }))}
        series={[
          ...(pacific.length ? [{ key: "clicks", label: "Download clicks", color: "var(--series-1)", kind: "line" } satisfies SeriesDef] : []),
          { key: "dmg", label: "Files downloaded", color: "var(--series-2)", kind: "line" },
          { key: "installs", label: "Active installs", color: "var(--series-3)", kind: "line" },
        ]} />
    </Block>
  );
}

function Funnel({ dashboard }: { dashboard: Dashboard }) {
  const steps = dashboard.funnel;
  // Active installs are the installed base, not a step: shown apart, with no rate leading to them.
  const chain = steps.filter((step) => step.id !== "installs");
  const base = steps.find((step) => step.id === "installs");
  const top = typeof steps[0]?.value === "number" ? steps[0].value : null;
  const topDays = steps[0]?.window ? countDays(steps[0].window) : null;
  // A step's days, and when counting started inside the period.
  const stepDays = (step: Dashboard["funnel"][number]) => (step.window ? formatCounted(step.window, dashboard.kpis[step.id].period, daysText(sourceDays(dashboard, step.source), step.window)) : "no days yet");
  // A step names its days only when they are not the page's (all of the period, on US Pacific days).
  const stepNote = (step: Dashboard["funnel"][number]) => {
    const period = dashboard.kpis[step.id].period;
    return step.dayBasis === "US Pacific" && step.window && sameWindow(step.window, period) ? "" : `, ${stepDays(step)}`;
  };
  // A rate over fewer days than its steps' says which days.
  const rateDays = (step: Dashboard["funnel"][number], index: number) => {
    const days = step.fromPrevious?.window;
    if (!days || (sameWindow(days, step.window) && sameWindow(days, steps[index - 1]?.window ?? null))) return "";
    return ` · ${formatWindow(days)}, ${countDays(days) === 1 ? "the only day" : "the days"} both were counted`;
  };
  // Where it leaks: the step with the fewest per 100 of the one before, among the rates that can be shown.
  const leak = chain.filter((step) => step.fromPrevious?.perHundred !== null && step.fromPrevious?.perHundred !== undefined)
    .sort((a, b) => a.fromPrevious!.perHundred! - b.fromPrevious!.perHundred!)[0];
  const before = leak ? steps[steps.indexOf(leak) - 1] : undefined;
  return (
    <Block id="funnel" title="From visit to install" description="Each step's total over its own counted days, and how many reach the next."
      empty={steps.every((step) => step.value === null) ? "No numbers for these days yet." : null}
      limits="Steps count different things from different sources."
      more={`Every step is counted on US Pacific days. ${counterDaysText(dashboard.counter)} No rate and no bar sets a UTC day against clicks. A rate is shown only from a base of 20, and only over the US Pacific days both steps were counted. A bar is drawn to scale only beside steps counted on as many US Pacific days. Active installs are every Mac running clemii, so no rate leads to them. Only download clicks can be split by source (in Where downloads come from): page views are not imported per source, and an update check carries none.`}>
      {leak && before && (
        <p className="mb-4 rounded-lg bg-muted/60 px-3 py-2 text-[13px] leading-5" data-fact="leak">
          <span className="font-medium">The biggest drop:</span> from {before.label.toLowerCase()} to {leak.label.toLowerCase()}, <span className="tabular font-medium">{formatRate(leak.fromPrevious!.perHundred!)}</span> {leak.fromPrevious!.note.replace(/ \(.*\)$/, "")}.
        </p>
      )}
      <ol className="flex flex-col">
        {chain.map((step, index) => {
          // Bars are to scale only between steps counted on as many US Pacific days; otherwise a shorter count, or other hours, would read as a drop.
          const pacific = step.dayBasis === "US Pacific";
          const toScale = pacific && step.window && topDays !== null && countDays(step.window) === topDays;
          const width = top && typeof step.value === "number" && index < 3 && toScale ? Math.max(1, Math.min(100, (step.value / top) * 100)) : null;
          return (
            <li key={step.id} data-step={step.id}>
              {step.fromPrevious && (
                <p className="my-1 flex items-center gap-2 py-0.5 text-[13px] text-muted-foreground sm:pl-[172px]">
                  <ArrowDown aria-hidden className="size-3.5 shrink-0" />
                  {step.fromPrevious.perHundred !== null
                    ? <span><span className="tabular font-semibold text-foreground">{formatRate(step.fromPrevious.perHundred)}</span> {step.fromPrevious.note}{rateDays(step, index)}</span>
                    : <span>{step.fromPrevious.missing ?? step.fromPrevious.note}{step.fromPrevious.missing && rateDays(step, index)}</span>}
                </p>
              )}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[156px_minmax(0,1fr)_84px]">
                <span className="text-sm font-medium">{step.label}</span>
                {index > 0 && typeof step.value === "number" && !toScale ? (
                  <span className="order-3 col-span-2 flex h-6 items-center rounded-[5px] border border-dashed px-2 text-xs text-muted-foreground sm:order-none sm:col-span-1" data-not-to-scale>
                    <span className="truncate">{pacific ? "Not to scale: counted on other days than page views" : step.dayBasis === "UTC" ? "Not to scale: UTC days" : "Not to scale: partly UTC days"}</span>
                  </span>
                ) : (
                  <span className={cn("order-3 col-span-2 h-6 overflow-hidden rounded-[5px] sm:order-none sm:col-span-1", index < 3 && "bg-[var(--funnel-track)]")}>
                    {width !== null && <span className="block h-full rounded-[5px] bg-[var(--series-1)]" style={{ width: `${width}%` }} />}
                  </span>
                )}
                <span className="tabular text-right text-base font-semibold">{formatShown(step.value)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground sm:pl-[172px]">{step.basis}{stepNote(step)}</p>
            </li>
          );
        })}
      </ol>
      {base && (
        <div data-step="installs" className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-dashed px-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-sm font-medium">{base.label}, avg. per day</span>
            <span className="block text-xs text-muted-foreground">Installed base, not a step: every Mac running clemii, so no rate leads here.</span>
            {stepNote(base) && <span className="block text-xs text-muted-foreground">{stepDays(base)}</span>}
          </span>
          <span className="tabular text-base font-semibold">{formatShown(base.value)}</span>
        </div>
      )}
    </Block>
  );
}

function Sources({ dashboard }: { dashboard: Dashboard }) {
  const { buckets, days, campaigns, comparable, recordedSince, top } = dashboard.sources;
  // Source unknown at the bottom of each bar, the known sources above it in their slot order, the hidden part on top.
  const stacked = [...buckets.filter((bucket) => bucket.id === "unknown"), ...buckets.filter((bucket) => bucket.id !== "unknown")];
  const series: SeriesDef[] = [
    ...stacked.filter((bucket) => bucket.counted).map((bucket): SeriesDef => ({ key: bucket.id, label: bucket.label, color: sourceColors[bucket.id]!, kind: "bar", stack: "sources" })),
    ...(days.some((day) => day.hidden) ? [hiddenSeries("sources")] : []),
  ];
  const rows: ChartRow[] = days.map((day) => ({ date: day.date, ...day.values, hidden: day.hidden || null }));
  // Ranked: most downloads first, Source unknown and the uncounted last.
  const ranked = [...buckets].sort((a, b) => Number(b.counted) - Number(a.counted) || Number(a.id === "unknown") - Number(b.id === "unknown")
    || (typeof b.value === "number" ? b.value : -1) - (typeof a.value === "number" ? a.value : -1));
  return (
    <Block id="sources" title="Where downloads come from" description={windowText(dashboard.website) ?? undefined}
      empty={dashboard.website.status !== "ok" ? dashboard.website.message : null}
      limits={<>Download clicks only: installs carry no source.{!comparable && (dashboard.website.noComparison
        ? <> {dashboard.website.noComparison}</>
        : <> Change per source: shown once both periods start on or after {formatDay(recordedSince, true)}.</>)}</>}
      more={<>A download&apos;s source is its link&apos;s campaign tags, or else the site the visitor came from, which clemii.com passes to its download links (from {formatDay(recordedSince, true)}). A download without either that started on an article counts as Articles; the rest (earlier downloads, and visitors who ask not to be tracked) is Source unknown. The sources add up to the download clicks. A source with 1 to 4 shows as &lt;5, and more are hidden, smallest first, until the hidden ones are two or more adding up to 5 or more; they are drawn together as Hidden together, so the bars reach the clicks without giving a small count away. A share is shown only from 20 clicks.</>}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <TrendChart label="Downloads by source per day" rows={rows} series={series} annotations={dashboard.annotations} dayBasis="US Pacific" totalLabel="Download clicks" height={280} />
        <div className="flex min-w-0 flex-col gap-2">
          <Table aria-label="Sources, most download clicks first">
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="h-8 pl-0 text-xs">Source</TableHead>
                <TableHead scope="col" className="h-8 text-right text-xs">Clicks</TableHead>
                <TableHead scope="col" className={cn("h-8 w-[96px] text-xs", !comparable && "pr-0")}>Share</TableHead>
                {comparable && <TableHead scope="col" className="h-8 pr-0 text-right text-xs">Change</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {ranked.map((bucket) => (
                <TableRow key={bucket.id} data-source={bucket.id}>
                  <TableHead scope="row" className="h-10 pl-0 font-normal text-foreground">
                    <span className="flex items-center gap-2">
                      <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: sourceColors[bucket.id] ?? "transparent", border: bucket.counted ? undefined : "1px dashed var(--border-strong)" }} />
                      <span className="truncate">{bucket.label}</span>
                      {top?.id === bucket.id && <Crown aria-label="Most download clicks" className="size-3.5 shrink-0 text-muted-foreground" />}
                    </span>
                  </TableHead>
                  {bucket.counted ? (
                    <>
                      <TableCell className="tabular py-2 text-right font-semibold">{formatShown(bucket.value)}</TableCell>
                      <TableCell className={cn("py-2", !comparable && "pr-0")}>
                        <span className="flex items-center gap-2">
                          <span aria-hidden className="h-1.5 w-10 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-foreground/60" style={{ width: `${(bucket.share ?? 0) * 100}%` }} /></span>
                          <span className="tabular text-xs text-muted-foreground">{bucket.share === null ? "–" : formatPercent(bucket.share)}</span>
                        </span>
                      </TableCell>
                      {comparable && <TableCell className="tabular py-2 pr-0 text-right"><ChangeCell change={bucket.change} /></TableCell>}
                    </>
                  ) : <TableCell colSpan={comparable ? 3 : 2} className="py-2 pr-0 text-right text-[13px] text-muted-foreground">Not counted yet</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="lg:col-span-2">
            <h3 className="mb-1.5 text-[13px] font-semibold">Campaigns, links and sites</h3>
            {campaigns.length ? (
              <ul className="grid text-sm md:grid-cols-2 md:gap-x-8 [&>li]:border-b" aria-label="Campaigns, links and sites, most download clicks first">
                {campaigns.slice(0, 8).map((row, index) => (
                  <li key={[row.source, row.medium, row.campaign, row.content].join("/")} className="flex items-center justify-between gap-3 py-2">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="tabular w-4 shrink-0 text-right text-xs text-muted-foreground">{index + 1}</span>
                      <span className="min-w-0">
                        <span className="block truncate">{row.link ?? (row.campaign ? `${row.source} / ${row.campaign}` : row.source)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{row.medium || row.campaign ? [row.source, row.medium, row.campaign, row.content].filter(Boolean).join(" · ") : "referring site"}</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {comparable && <ChangeCell change={row.change} />}
                      <span className="tabular w-10 text-right font-semibold">{formatShown(row.downloads)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-[13px] text-muted-foreground">No download came through a tagged link or a referring site in these days.</p>}
        </div>
      </div>
    </Block>
  );
}

/**
 * A daily total split by version: versions as stacked bars under the day's
 * total as a line, so a hidden count leaves the bars short of the line
 * instead of breaking a shape. The table has every day's total first.
 */
function PerDayByVersion({ dashboard, data, label, totalLabel }: { dashboard: Dashboard; data: Dashboard["installs"]; label: string; totalLabel: string }) {
  const { versions, days } = data;
  const colorOf = versionColors(dashboard);
  const basisOf = (date: string) => basisOn(dashboard.counter, date);
  const mixed = new Set(days.map((day) => basisOf(day.date))).size > 1;
  const series: SeriesDef[] = [
    ...versions.map((version): SeriesDef => ({ key: version, label: versionLabel(version), color: colorOf(version), kind: "bar", stack: "versions" })),
    ...(days.some((day) => day.hidden) ? [hiddenSeries("versions")] : []),
    { key: "total", label: "All versions", color: "var(--foreground)", kind: "line" },
  ];
  return (
    <TrendChart label={label} annotations={dashboard.annotations} dayBasis={basisOf}
      rows={days.map((day) => ({ date: day.date, ...day.byVersion, hidden: day.hidden || null, total: day.total }))} series={series}
      table={{
        columns: ["Day", totalLabel, ...versions.map(versionLabel)],
        rows: days.map((day) => ({ label: mixed ? `${formatDay(day.date, true)} (${basisOf(day.date)})` : formatDay(day.date, true), cells: [formatShown(day.total), ...versions.map((version) => formatShown(day.byVersion[version]))] })),
      }} />
  );
}

function Installs({ dashboard }: { dashboard: Dashboard }) {
  const latest = latestCountedDay(dashboard.kpis.installs);
  return (
    <Block id="installs" title="Installs over time" description={windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : null}
      limits="Active Macs each day, by version; before alpha 17 a Mac checks only when asked."
      more={`A Mac counts on a day when clemii checked for updates that day; days are never linked, so the same Mac counts again the next day. Before alpha 17 clemii checked only when someone chose Check for Updates…, so Macs on older versions are mostly missing until they update (release notes of 0.1.0-alpha.17); every release before alpha 17 reports 0.1.0, so its Macs are Other versions. Versions outside the release catalog are Other. A version with 1 to 4 installs that day shows as <5, and more are hidden until the hidden ones are two or more adding up to 5 or more; they are drawn together as Hidden together, so the bars reach the day's total. A day without numbers is a gap, never drawn across. An update check carries no source, so installs cannot be split by channel. ${counterDaysText(dashboard.counter)}`}>
      {latest && (
        <p className="mb-3 text-[13px] text-muted-foreground" data-fact="latest-installs">
          Latest day, {formatDay(latest.date)}: <span className="tabular font-semibold text-foreground">{formatShown(latest.value)}</span> active installs; on average <span className="tabular font-semibold text-foreground">{formatShown(dashboard.kpis.installs.value)}</span> a day.
        </p>
      )}
      <PerDayByVersion dashboard={dashboard} data={dashboard.installs} label="Active installs per day, by version" totalLabel="Active installs" />
    </Block>
  );
}

function Updates({ dashboard }: { dashboard: Dashboard }) {
  const kpi = dashboard.kpis.updates;
  const latest = latestCountedDay(kpi);
  return (
    <Block id="updates" title="Updates per day" description={windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : null}
      limits="Update downloads started (ZIP or delta), by the version they update to; not installs."
      more="An update download counts when the update server delivers the full ZIP or a delta from its first byte, so a resumed download counts once; a retry or a repeat counts again, and within a day repeats from one Mac are merged only while the counter's memory of the day holds (minutes), so read it as an upper bound. A download started is not an install. A ZIP's version comes from its file name, a delta's from the build it updates to; builds outside the release catalog, and files the counter could not read, are Other. The disk image (DMG) from clemii.com is a new install or a reinstall and counts under Files downloaded. 1 to 4 shows as <5, and hidden counts follow the same rule as installs.">
      {kpi.value !== null && (
        <p className="mb-3 text-[13px] text-muted-foreground" data-fact="updates-total">
          {latest && <>Latest day, {formatDay(latest.date)}: <span className="tabular font-semibold text-foreground">{formatShown(latest.value)}</span> update downloads started; </>}
          <span className="tabular font-semibold text-foreground">{formatShown(kpi.value)}</span> over the {countDays(kpi.window!) === 1 ? "day" : `${countDays(kpi.window!)} days`} counted.
        </p>
      )}
      <PerDayByVersion dashboard={dashboard} data={dashboard.updates} label="Update downloads started per day, by the version they update to" totalLabel="Update downloads" />
    </Block>
  );
}

/** Why a share at day 1, 3 or 7 is a dash: the rule in server/kpis.ts (shareOnOrNewer). */
const shareLeftOut = "Left out: that day the installs on it, or on older versions, were 1 to 4 (the share would give them away), or fewer than 5 installs checked in, or the day is not counted yet.";

const milestoneText = (milestone: Dashboard["versions"]["releases"][number]["to50"]) =>
  milestone.status === "reached" ? `${milestone.days} ${milestone.days === 1 ? "day" : "days"}`
    : milestone.status === "not_yet" ? "not yet" : milestone.status === "before_counting" ? "before counting" : "no data";

function Versions({ dashboard }: { dashboard: Dashboard }) {
  const { shares, releases } = dashboard.versions;
  // The order and colours of Installs over time (newest first, then Other), so the two charts read together.
  const order = dashboard.installs.versions;
  const seen = new Set(shares.flatMap((day) => Object.keys(day.shares)));
  const versions = [...order.filter((version) => seen.has(version)), ...[...seen].filter((version) => !order.includes(version))];
  const colorOf = versionColors(dashboard);
  const series: SeriesDef[] = [
    ...versions.map((version): SeriesDef => ({ key: version, label: versionLabel(version), color: colorOf(version), kind: "bar", stack: "shares" })),
    ...(shares.some((day) => day.hidden) ? [hiddenSeries("shares")] : []),
  ];
  return (
    <Block id="versions" title="Versions and update speed" description={windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : null}
      limits="Shares of each day's active installs; nobody is followed from one version to the next."
      more="Days with fewer than 5 installs are left out, and a count hidden in Installs over time has no share. A newer version counts as on a release; a share at day 1, 3 or 7 is left out when the installs on it or on older versions are 1 to 4. Days to 50% and 90% count from the release day; 'before counting' means it was reached before the counter's first day. A share shown as – was left out: that day the installs on it, or on older versions, were 1 to 4, or fewer than 5 installs checked in, or the day is not counted yet.">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <TrendChart label="Share of installs per version, per day" percent annotations={dashboard.annotations} dayBasis={(date) => basisOn(dashboard.counter, date)}
          rows={shares.map((day) => ({ date: day.date, ...Object.fromEntries(versions.map((version) => [version, day.shares[version] ?? 0])), hidden: day.hidden || null }))} series={series} />
        <div className="flex min-w-0 flex-col gap-2">
          <Table className="table-fixed">
            <colgroup>
              <col />
              <col className="hidden w-[12%] sm:table-column" /><col className="hidden w-[12%] sm:table-column" /><col className="hidden w-[12%] sm:table-column" />
              <col className="w-[30%] sm:w-[22%]" /><col className="w-[30%] sm:w-[22%]" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="h-8 pl-0 text-xs">Release</TableHead>
                <TableHead scope="col" className="hidden h-8 text-right text-xs sm:table-cell" title="Share on it or a newer version, 1 day after release">Day 1</TableHead>
                <TableHead scope="col" className="hidden h-8 text-right text-xs sm:table-cell" title="Share on it or a newer version, 3 days after release">Day 3</TableHead>
                <TableHead scope="col" className="hidden h-8 text-right text-xs sm:table-cell" title="Share on it or a newer version, 7 days after release">Day 7</TableHead>
                <TableHead scope="col" className="h-8 text-right text-xs">To 50%</TableHead>
                <TableHead scope="col" className="h-8 pr-0 text-right text-xs">To 90%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {releases.map((release) => (
                <TableRow key={release.version} data-release={release.version}>
                  <TableHead scope="row" className="h-10 pl-0 font-normal whitespace-nowrap text-foreground">
                    {versionLabel(release.version)} <span className="block text-xs text-muted-foreground">{formatDay(release.date)}</span>
                  </TableHead>
                  {(["d1", "d3", "d7"] as const).map((key) => (
                    <TableCell key={key} className="tabular hidden py-2 text-right sm:table-cell">
                      {release.shares[key] === null ? <span title={shareLeftOut} className="cursor-help text-muted-foreground underline decoration-dotted underline-offset-4">–</span> : formatShare(release.shares[key])}
                    </TableCell>
                  ))}
                  <TableCell className="tabular py-2 text-right sm:whitespace-nowrap">{milestoneText(release.to50)}</TableCell>
                  <TableCell className="tabular py-2 pr-0 text-right sm:whitespace-nowrap">{milestoneText(release.to90)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </Block>
  );
}

function Posts({ dashboard }: { dashboard: Dashboard }) {
  const { rows, window, message } = dashboard.posts;
  return (
    <Block id="posts" title="Posts that bring downloads" description={window ? formatCounted(window, dashboard.website.period, "US Pacific days") : undefined} empty={rows.length ? null : message}
      limits="Downloads that started on a post's pages, tagged or not."
      more="Page views from every source. A download from another page after reading a post counts for that page. Per 100 views is shown only from 20 page views.">
      <ol className="flex flex-col divide-y sm:hidden" aria-label="Posts, most downloads first">
        {rows.map((post, index) => (
          <li key={post.postId} className="py-2.5">
            <p className="flex gap-2 text-sm"><span className="tabular w-4 shrink-0 text-right text-xs leading-5 text-muted-foreground">{index + 1}</span><span>{post.title}</span></p>
            <p className="tabular mt-1 pl-6 text-[13px] text-muted-foreground">
              <span className="font-semibold text-foreground">{formatShown(post.downloads)}</span> downloads · {formatShown(post.pageviews)} views{post.perHundred !== null && <> · {post.perHundred.toFixed(1)} per 100</>}
            </p>
          </li>
        ))}
      </ol>
      <div className="hidden sm:block"><Table aria-label="Posts, most downloads first">
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="h-8 pl-0 text-xs">Post</TableHead>
            <TableHead scope="col" className="h-8 text-right text-xs">Views</TableHead>
            <TableHead scope="col" className="h-8 text-right text-xs">Downloads</TableHead>
            <TableHead scope="col" className="h-8 pr-0 text-right text-xs whitespace-nowrap">Per 100 views</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((post, index) => (
            <TableRow key={post.postId}>
              <TableHead scope="row" className="h-10 py-2 pl-0 font-normal text-foreground">
                <span className="flex gap-2.5"><span className="tabular w-4 shrink-0 text-right text-xs leading-5 text-muted-foreground">{index + 1}</span><span>{post.title}</span></span>
              </TableHead>
              <TableCell className="tabular py-2 text-right text-muted-foreground">{formatShown(post.pageviews)}</TableCell>
              <TableCell className="tabular py-2 text-right font-semibold">{formatShown(post.downloads)}</TableCell>
              <TableCell className="tabular py-2 pr-0 text-right">{post.perHundred === null ? "–" : post.perHundred.toFixed(1)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table></div>
    </Block>
  );
}
