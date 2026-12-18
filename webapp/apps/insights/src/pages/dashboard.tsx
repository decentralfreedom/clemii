// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard, in funnel order: the headline KPIs against the period
// before, the funnel, where downloads come from, files against installs,
// installs over time, versions and update speed, the posts that drive
// downloads, and the annotations on every time axis.
import { ArrowRight } from "lucide-react";
import { Block } from "@/components/block";
import { TrendChart, type ChartRow, type SeriesDef } from "@/components/charts";
import { KpiTile } from "@/components/kpi-tile";
import { Annotations } from "@/components/annotations";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Dashboard } from "@/lib/api";
import { formatChange, formatDay, formatNumber, formatShare, formatShown, formatWindow } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dayBasisOf, metrics } from "@/lib/metrics";

export const sourceColors: Record<string, string> = {
  producthunt: "var(--series-3)", search: "var(--series-5)", direct: "var(--series-7)", articles: "var(--series-1)", other: "var(--series-4)", unknown: "var(--series-other)",
};
/** The part of a stacked bar whose counts are hidden (two or more, together 5 or more), so a bar still reaches its day's total. */
const hiddenSeries = (stack: string): SeriesDef => ({ key: "hidden", label: "Hidden together", color: "var(--series-hidden)", kind: "bar", stack });
const versionColor = (index: number, version: string) => (version === "other" ? "var(--series-other)" : `var(--series-${(index % 6) + 1})`);
const versionLabel = (version: string) => (version === "other" ? "Other versions" : version.replace(/^0\.1\.0-alpha\./, "alpha "));

function windowText(status: Dashboard["website"]) {
  if (!status.window) return null;
  const lag = status.lagDays ? ` (ends ${status.lagDays} ${status.lagDays === 1 ? "day" : "days"} early: the last ${status.lagDays === 1 ? "one is" : "ones are"} not counted yet)` : "";
  return `${formatWindow(status.window)}, ${status.dayBasis} days${lag}`;
}

export function DashboardPage({ dashboard, compare, href }: { dashboard: Dashboard; compare: boolean; href: (path: string) => string }) {
  const { website, counter, kpis } = dashboard;
  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="kpis-title">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="kpis-title" className="text-lg font-semibold tracking-tight">This period against the one before</h2>
          <p className="text-sm text-muted-foreground">Absolute numbers first, then the change; a percentage only from a base of 20; 1 to 4 shows as &lt;5.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 md:[&>*:last-child]:col-span-1">
          {metrics.map((metric) => (
            <KpiTile key={metric.id} id={metric.id} title={metric.title} unit={metric.unit} kpi={kpis[metric.id]} dayBasis={dayBasisOf(metric.source)} href={href(`/metrics/${metric.id}`)} compare={compare} />
          ))}
        </div>
        {(website.message || counter.message) && (
          <ul className="mt-3 flex flex-col gap-1 text-sm text-muted-foreground" aria-label="Sources">
            {website.message && <li data-source="website">Website: {website.message}</li>}
            {counter.message && <li data-source="counter">Installs and files: {counter.message}</li>}
          </ul>
        )}
      </section>

      <Funnel dashboard={dashboard} />
      <Sources dashboard={dashboard} compare={compare} />

      <div className="grid gap-5 xl:grid-cols-2">
        <Block id="deliveries" title="Downloads to installs" description={windowText(counter) ?? windowText(website) ?? undefined}
          empty={counter.status !== "ok" ? counter.message : null}
          limits="New installs cannot be told apart from Macs that were already counted: installs checking in are all of them, so a rise after files are delivered is the closest sign of new ones. Download clicks are US Pacific days, files and installs UTC days.">
          <TrendChart label="Download clicks, files delivered and installs checking in" dayBasis="UTC; clicks US Pacific" annotations={dashboard.annotations}
            rows={dashboard.deliveries.map((day) => ({ date: day.date, clicks: day.clicks, dmg: day.dmg, installs: day.installs }))}
            series={[
              { key: "clicks", label: "Download clicks", color: "var(--series-1)", kind: "line" },
              { key: "dmg", label: "Files delivered", color: "var(--series-3)", kind: "line" },
              { key: "installs", label: "Installs checking in", color: "var(--series-2)", kind: "line" },
            ]} />
        </Block>
        <Installs dashboard={dashboard} />
      </div>

      <Versions dashboard={dashboard} />

      <div className="grid gap-5 xl:grid-cols-2">
        <Posts dashboard={dashboard} />
        <Block id="annotations" title="Annotations" description="Events marked on every chart's time axis, on UTC days."
          limits="Stored in the CMS; each change is in its History under the Insights token, and in Insights' log with your GitHub login.">
          <Annotations annotations={dashboard.annotations} />
        </Block>
      </div>
    </div>
  );
}

function Funnel({ dashboard }: { dashboard: Dashboard }) {
  const steps = dashboard.funnel;
  const top = typeof steps[0]?.value === "number" ? steps[0].value : null;
  return (
    <Block id="funnel" title="From visit to install" description="Each step's total over its own complete days, and how many reach the next."
      empty={steps.every((step) => step.value === null) ? "No numbers for these days yet." : null}
      limits="The steps count different things from different sources: page views and clicks on clemii.com (US Pacific days), files and installs from the update server (UTC days). A rate is shown only from a base of 20; installs that check in are every Mac running clemii, so no rate leads to them.">
      <ol className="flex flex-col gap-1">
        {steps.map((step, index) => {
          const width = top && typeof step.value === "number" && index < 3 ? Math.max(1.5, Math.min(100, (step.value / top) * 100)) : null;
          return (
            <li key={step.id} data-step={step.id}>
              {step.fromPrevious && (
                <p className="my-1.5 flex items-center gap-2 pl-1 text-sm text-muted-foreground">
                  <ArrowRight aria-hidden className="size-3.5 rotate-90" />
                  {step.fromPrevious.perHundred !== null
                    ? <span><span className="tabular font-medium text-foreground">{formatNumber(step.fromPrevious.perHundred)}</span> {step.fromPrevious.note}</span>
                    : <span>{step.fromPrevious.note.startsWith("No rate") ? step.fromPrevious.note
                      : step.value === null || steps[index - 1]?.value === null ? "No rate: one of the two steps is not counted yet"
                        : "No rate: the step before is under 20"}</span>}
                </p>
              )}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[180px_minmax(0,1fr)_96px]">
                <span className="text-sm font-medium">{step.label}</span>
                <span className={cn("order-3 col-span-2 h-7 overflow-hidden rounded-md sm:order-none sm:col-span-1", index < 3 && "bg-muted")}>
                  {width !== null && <span className="block h-full rounded-md bg-[var(--series-1)]" style={{ width: `${width}%` }} />}
                </span>
                <span className="tabular text-right text-lg font-semibold">{formatShown(step.value)}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground sm:pl-[196px]">{step.basis}, {step.window ? `${formatWindow(step.window)}, ${dayBasisOf(step.source)}` : "no days yet"}</p>
            </li>
          );
        })}
      </ol>
    </Block>
  );
}

function Sources({ dashboard, compare }: { dashboard: Dashboard; compare: boolean }) {
  const { buckets, days, campaigns } = dashboard.sources;
  const series: SeriesDef[] = [
    ...buckets.filter((bucket) => bucket.counted).map((bucket): SeriesDef => ({ key: bucket.id, label: bucket.label, color: sourceColors[bucket.id]!, kind: "bar", stack: "sources" })),
    ...(days.some((day) => day.hidden) ? [hiddenSeries("sources")] : []),
  ];
  const rows: ChartRow[] = days.map((day) => ({ date: day.date, ...day.values, hidden: day.hidden || null }));
  return (
    <Block id="sources" title="Downloads by source" description={windowText(dashboard.website) ?? undefined}
      empty={dashboard.website.status !== "ok" ? dashboard.website.message : null}
      limits="A download's source is its link's campaign tags, or else the site the visitor came from, which clemii.com passes to its download links (from 18 December 2026; PRD R4). A download without either that started on an article counts as Articles; the rest (earlier downloads, and visitors who ask not to be tracked) is Source unknown. The sources add up to the download clicks. A source with 1 to 4 shows as <5, and more are hidden, smallest first, until the hidden ones are two or more adding up to 5 or more; they are drawn together as Hidden together, so the bars reach the clicks without giving a small count away.">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <TrendChart label="Downloads by source per day" rows={rows} series={series} annotations={dashboard.annotations} dayBasis="US Pacific" />
        <div className="flex flex-col gap-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="h-9">Source</TableHead>
                <TableHead scope="col" className="h-9 text-right">Downloads</TableHead>
                <TableHead scope="col" className="h-9 text-right">{compare ? "Change" : "Before"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {buckets.map((bucket) => {
                const change = formatChange(bucket.change);
                return (
                  <TableRow key={bucket.id} data-source={bucket.id}>
                    <TableHead scope="row" className="h-10 font-normal text-foreground">
                      <span className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: sourceColors[bucket.id] ?? "transparent", border: bucket.counted ? undefined : "1px dashed var(--border-strong)" }} />{bucket.label}</span>
                    </TableHead>
                    {bucket.counted ? (
                      <>
                        <TableCell className="tabular py-2 text-right font-medium">{formatShown(bucket.value)}</TableCell>
                        <TableCell className="tabular py-2 text-right text-muted-foreground">
                          {compare ? (change ? <TrendBadge direction={change.direction} value={change.percent ?? change.delta} /> : "–") : formatShown(bucket.previous)}
                        </TableCell>
                      </>
                    ) : <TableCell colSpan={2} className="py-2 text-right text-sm text-muted-foreground">Not counted yet</TableCell>}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div>
            <h3 className="mb-2 text-sm font-medium">Campaigns and sites</h3>
            {campaigns.length ? (
              <ul className="flex flex-col divide-y text-sm">
                {campaigns.slice(0, 6).map((row) => (
                  <li key={[row.source, row.medium, row.campaign, row.content].join("/")} className="flex items-baseline justify-between gap-3 py-1.5">
                    <span className="min-w-0">
                      <span className="block truncate">{row.link ?? (row.campaign ? `${row.source} / ${row.campaign}` : row.source)}</span>
                      <span className="block truncate text-xs text-muted-foreground">{row.medium || row.campaign ? [row.source, row.medium, row.campaign, row.content].filter(Boolean).join(" · ") : "referring site"}</span>
                    </span>
                    <span className="tabular font-medium">{formatShown(row.downloads)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No download came through a tagged link or a referring site in these days.</p>}
          </div>
        </div>
      </div>
    </Block>
  );
}

function Installs({ dashboard }: { dashboard: Dashboard }) {
  const { versions, days } = dashboard.installs;
  // Versions as stacked bars under the day's total as a line: a hidden count leaves the bars short of the line instead of breaking a shape.
  const series: SeriesDef[] = [
    ...versions.map((version, index): SeriesDef => ({ key: version, label: versionLabel(version), color: versionColor(index, version), kind: "bar", stack: "versions" })),
    ...(days.some((day) => day.hidden) ? [hiddenSeries("versions")] : []),
    { key: "total", label: "All versions", color: "var(--foreground)", kind: "line" },
  ];
  return (
    <Block id="installs" title="Installs over time" description={windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : null}
      limits="Macs that checked for updates each UTC day, by the version they ran; versions outside the release catalog are Other. A version with 1 to 4 installs that day shows as <5, and more are hidden until the hidden ones are two or more adding up to 5 or more; they are drawn together as Hidden together, so the bars reach the day's total. A day without numbers is a gap, never drawn across.">
      <TrendChart label="Installs checking in per day, by version" annotations={dashboard.annotations} dayBasis="UTC"
        rows={days.map((day) => ({ date: day.date, ...day.byVersion, hidden: day.hidden || null, total: day.total }))} series={series}
        table={{
          columns: ["Day", "All versions", ...versions.map(versionLabel)],
          rows: days.map((day) => ({ label: formatDay(day.date, true), cells: [formatShown(day.total), ...versions.map((version) => formatShown(day.byVersion[version]))] })),
        }} />
    </Block>
  );
}

const milestoneText = (milestone: Dashboard["versions"]["releases"][number]["to50"]) =>
  milestone.status === "reached" ? `${milestone.days} ${milestone.days === 1 ? "day" : "days"}`
    : milestone.status === "not_yet" ? "not yet" : milestone.status === "before_counting" ? "before counting" : "no data";

function Versions({ dashboard }: { dashboard: Dashboard }) {
  const { shares, releases } = dashboard.versions;
  const versions = [...new Set(shares.flatMap((day) => Object.keys(day.shares)))]
    .sort((a, b) => (a === "other" ? 1 : b === "other" ? -1 : b.localeCompare(a, "en", { numeric: true })));
  // A version keeps its colour from Installs over time, so the two charts read together.
  const order = dashboard.installs.versions;
  const colorOf = (version: string) => versionColor(order.includes(version) ? order.indexOf(version) : order.length + versions.indexOf(version), version);
  const series: SeriesDef[] = [
    ...versions.map((version): SeriesDef => ({ key: version, label: versionLabel(version), color: colorOf(version), kind: "bar", stack: "shares" })),
    ...(shares.some((day) => day.hidden) ? [hiddenSeries("shares")] : []),
  ];
  return (
    <Block id="versions" title="Versions and update speed" description={windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : null}
      limits="Shares of the installs that checked in each UTC day; days with fewer than 5 installs are left out, and a count hidden in Installs over time has no share. A newer version counts as on a release; a share at day 1, 3 or 7 is left out when the installs on it or on older versions are 1 to 4. Days to 50% and 90% count from the release day; 'before counting' means it was reached before the counter's first day. Nobody is followed from one version to the next.">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <TrendChart label="Share of installs per version, per day" percent annotations={dashboard.annotations} dayBasis="UTC"
          rows={shares.map((day) => ({ date: day.date, ...Object.fromEntries(versions.map((version) => [version, day.shares[version] ?? 0])), hidden: day.hidden || null }))} series={series} />
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="h-9">Release</TableHead>
                <TableHead scope="col" className="hidden h-9 text-right sm:table-cell">Day 1</TableHead>
                <TableHead scope="col" className="hidden h-9 text-right sm:table-cell">Day 3</TableHead>
                <TableHead scope="col" className="hidden h-9 text-right sm:table-cell">Day 7</TableHead>
                <TableHead scope="col" className="h-9 text-right">To 50%</TableHead>
                <TableHead scope="col" className="h-9 text-right">To 90%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {releases.map((release) => (
                <TableRow key={release.version} data-release={release.version}>
                  <TableHead scope="row" className="h-10 font-normal whitespace-nowrap text-foreground">
                    {versionLabel(release.version)} <span className="block text-xs text-muted-foreground sm:inline">{formatDay(release.date)}</span>
                  </TableHead>
                  {(["d1", "d3", "d7"] as const).map((key) => <TableCell key={key} className="tabular hidden py-2 text-right sm:table-cell">{formatShare(release.shares[key])}</TableCell>)}
                  <TableCell className="tabular py-2 text-right sm:whitespace-nowrap">{milestoneText(release.to50)}</TableCell>
                  <TableCell className="tabular py-2 text-right sm:whitespace-nowrap">{milestoneText(release.to90)}</TableCell>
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
    <Block id="posts" title="Posts that drive downloads" description={window ? `${formatWindow(window)}, US Pacific days` : undefined} empty={rows.length ? null : message}
      limits="Downloads that started on a post's pages, tagged or not; page views from every source. A download from another page after reading a post counts for that page.">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="h-9">Post</TableHead>
            <TableHead scope="col" className="h-9 text-right">Page views</TableHead>
            <TableHead scope="col" className="h-9 text-right">Downloads</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((post) => (
            <TableRow key={post.postId}>
              <TableHead scope="row" className="h-10 py-2 font-normal text-foreground">{post.title}</TableHead>
              <TableCell className="tabular py-2 text-right">{formatShown(post.pageviews)}</TableCell>
              <TableCell className="tabular py-2 text-right font-medium">{formatShown(post.downloads)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Block>
  );
}
