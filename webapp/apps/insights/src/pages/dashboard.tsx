// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard, numbers and shapes first: the headline numbers over one
// large chart (components/overview.tsx), then the funnel, then breakdowns as
// lists whose bars fill behind their labels: where downloads come from, the
// campaigns and links, the posts, the annotations, the versions and how fast
// releases spread. Every explanation is in a panel's info and in How we
// count; every per-day breakdown is in a "Show the data" table.
import { ArrowDown } from "lucide-react";
import { Annotations } from "@/components/annotations";
import { BarListHeader, BarRow, fillOf, maxOf, Value } from "@/components/bar-list";
import { Block } from "@/components/block";
import { DataTable } from "@/components/charts";
import { Overview } from "@/components/overview";
import { TrendBadge } from "@/components/ui/trend-badge";
import type { Dashboard } from "@/lib/api";
import { clampNote, countDays, formatChange, formatCounted, formatDay, formatPercent, formatRate, formatShare, formatShown } from "@/lib/format";
import { basisOn, counterDaysText, daysText, sourceDays } from "@/lib/metrics";
import { cn } from "@/lib/utils";

const versionLabel = (version: string) => (version === "other" ? "Other versions" : version.replace(/^0\.1\.0-alpha\./, "alpha "));

/** A block's days: the source's counted days, with when counting started inside the period and how far it lags. */
function windowText(status: Dashboard["website"]) {
  if (!status.window) return null;
  const lag = status.lagDays ? ` (ends ${status.lagDays} ${status.lagDays === 1 ? "day" : "days"} early: not counted yet)` : "";
  return `${formatCounted(status.window, status.period, daysText(status, status.window))}${lag}`;
}

const sameWindow = (a: { from: string; to: string } | null, b: { from: string; to: string } | null) => Boolean(a && b && a.from === b.from && a.to === b.to);
/** A few days in a row's few characters: "14 Dec to 18 Dec". */
const shortWindow = (window: { from: string; to: string }) => (window.from === window.to ? formatDay(window.from) : `${formatDay(window.from)} to ${formatDay(window.to)}`);

function Change({ change }: { change: Dashboard["sources"]["buckets"][number]["change"] }) {
  const formatted = formatChange(change);
  return formatted ? <TrendBadge direction={formatted.direction} value={formatted.percent ?? formatted.delta} /> : null;
}

export function DashboardPage({ dashboard, compare, href }: { dashboard: Dashboard; compare: boolean; href: (path: string) => string }) {
  const { website, counter } = dashboard;
  return (
    <div className="flex flex-col gap-6">
      <Overview dashboard={dashboard} compare={compare} href={href} />
      {(website.message || counter.message) && (
        <ul className="-mt-2 flex flex-col gap-1 px-1 text-[13px] text-muted-foreground" aria-label="Sources">
          {website.message && <li data-source="website">Website: {website.message}</li>}
          {counter.message && <li data-source="counter">App: {counter.message}</li>}
        </ul>
      )}
      <Funnel dashboard={dashboard} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Sources dashboard={dashboard} />
        <Campaigns dashboard={dashboard} />
        <Posts dashboard={dashboard} />
        <Block id="annotations" title="Annotations" description="US Pacific days"
          limits="Before and after is a comparison, not proof of cause."
          more="Each line has the download clicks in the same number of days on each side, from the annotation's day on (at most 7, as many as were counted), on the website's US Pacific days: the annotation's day is read as the US Pacific day of that date. Annotations are stored in the CMS; each change is in its History under the Insights token, and in Insights' log with your GitHub login.">
          <Annotations annotations={dashboard.annotations} impacts={dashboard.impacts} />
        </Block>
        <Versions dashboard={dashboard} />
        <UpdateSpeed dashboard={dashboard} />
      </div>
    </div>
  );
}

function Funnel({ dashboard }: { dashboard: Dashboard }) {
  const steps = dashboard.funnel;
  // Active installs are the installed base, not a step: shown apart, with no rate leading to them.
  const chain = steps.filter((step) => step.id !== "installs");
  const base = steps.find((step) => step.id === "installs");
  const top = typeof steps[0]?.value === "number" ? steps[0].value : null;
  const topDays = steps[0]?.window ? countDays(steps[0].window) : null;
  const stepDays = (step: Dashboard["funnel"][number]) => (step.window ? formatCounted(step.window, dashboard.kpis[step.id].period, daysText(sourceDays(dashboard, step.source), step.window)) : "no days yet");
  // A rate over fewer days than its steps' names them.
  const rateDays = (step: Dashboard["funnel"][number], index: number) => {
    const days = step.fromPrevious?.window;
    if (!days || (sameWindow(days, step.window) && sameWindow(days, chain[index - 1]?.window ?? null))) return null;
    return shortWindow(days);
  };
  // Where it leaks: the step with the fewest per 100 of the one before, among the rates that can be shown.
  const leak = chain.filter((step) => step.fromPrevious?.perHundred !== null && step.fromPrevious?.perHundred !== undefined)
    .sort((a, b) => a.fromPrevious!.perHundred! - b.fromPrevious!.perHundred!)[0];
  const baseClamp = base ? clampNote(base.window, dashboard.kpis.installs.period) : null;
  return (
    <Block id="funnel" title="From visit to install"
      description={<>{steps.map((step) => <span key={step.id} className="block">{step.label}: {stepDays(step)}.</span>)}</>}
      empty={steps.every((step) => step.value === null) ? "No numbers for these days yet." : null}
      limits="Steps count different things from different sources; active installs are the installed base, not a step."
      more={<>
        {steps.map((step) => <span key={step.id} className="block">{step.label}: {step.basis}.</span>)}
        <span className="mt-2 block">The rate in red is the biggest drop. Every step is counted on US Pacific days. {counterDaysText(dashboard.counter)} No rate and no bar sets a UTC day against clicks. A rate is shown only from a base of 20, and only over the US Pacific days both steps were counted; when those are fewer than a step&apos;s own, the rate names them. A bar is drawn to scale only beside steps counted on as many US Pacific days; otherwise it reads &quot;Not to scale&quot;. Direct links to the file count as files too. Active installs are every Mac running clemii, so no rate leads to them. Only download clicks can be split by source: page views are not imported per source, and an update check carries none.</span>
      </>}>
      <ol className="flex flex-col">
        {chain.map((step, index) => {
          // Bars are to scale only between steps counted on as many US Pacific days; otherwise a shorter count, or other hours, would read as a drop.
          const pacific = step.dayBasis === "US Pacific";
          const toScale = pacific && step.window && topDays !== null && countDays(step.window) === topDays;
          const notToScale = index > 0 && typeof step.value === "number" && !toScale;
          const width = top && typeof step.value === "number" && toScale ? Math.max(0.01, Math.min(1, step.value / top)) : 0;
          const clamp = clampNote(step.window, dashboard.kpis[step.id].period);
          const days = rateDays(step, index);
          const isLeak = leak === step;
          return (
            <li key={step.id} data-step={step.id}>
              {step.fromPrevious && (
                <p className={cn("flex items-center gap-1.5 py-1.5 pl-2.5 text-xs text-muted-foreground", isLeak && "text-state-danger")} data-leak={isLeak || undefined}>
                  <ArrowDown aria-hidden className="size-3.5 shrink-0" />
                  {step.fromPrevious.perHundred !== null
                    ? <span><span className="tabular font-semibold">{formatRate(step.fromPrevious.perHundred)}</span> {step.fromPrevious.note.replace(/ \(.*\)$/, "")}{days && <span className="text-muted-foreground"> · {days}</span>}</span>
                    : <span>{step.fromPrevious.missing ?? step.fromPrevious.note}{step.fromPrevious.missing && days && ` · ${days}`}</span>}
                  {isLeak && <span className="sr-only"> (the biggest drop)</span>}
                </p>
              )}
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className={cn("relative flex h-10 min-w-0 flex-1 items-center rounded-md", notToScale && "border border-dashed border-border")}>
                  {!notToScale && <span aria-hidden className="absolute inset-y-0 left-0 rounded-md bg-row-fill" style={{ width: `${width * 100}%` }} />}
                  <span className="relative min-w-0 truncate px-2.5 font-medium">{step.label}</span>
                  {notToScale && <span className="relative ml-auto shrink-0 pr-2.5 text-xs text-muted-foreground" data-not-to-scale>Not to scale</span>}
                </span>
                {clamp && <span className="tabular text-xs text-muted-foreground" data-clamp>{clamp}</span>}
                <Value className="w-16 text-base">{formatShown(step.value)}</Value>
              </div>
            </li>
          );
        })}
      </ol>
      {base && (
        <div data-step="installs" className="mt-4 flex items-center justify-between gap-3 border-t border-dashed pt-4 text-sm">
          <span className="min-w-0 px-2.5"><span className="font-medium">{base.label}</span> <span className="text-muted-foreground">· installed base, avg. per day</span></span>
          {baseClamp && <span className="tabular text-xs text-muted-foreground" data-clamp>{baseClamp}</span>}
          <Value className="w-16 text-base">{formatShown(base.value)}</Value>
        </div>
      )}
    </Block>
  );
}

function Sources({ dashboard }: { dashboard: Dashboard }) {
  const { buckets, days, comparable, recordedSince } = dashboard.sources;
  // Ranked: most downloads first, Source unknown and the uncounted last.
  const ranked = [...buckets].sort((a, b) => Number(b.counted) - Number(a.counted) || Number(a.id === "unknown") - Number(b.id === "unknown")
    || (typeof b.value === "number" ? b.value : -1) - (typeof a.value === "number" ? a.value : -1));
  const max = maxOf(buckets.map((bucket) => bucket.value));
  // The per-day table: Source unknown first, the known sources in their order, the hidden part last.
  const stacked = [...buckets.filter((bucket) => bucket.id === "unknown"), ...buckets.filter((bucket) => bucket.id !== "unknown")].filter((bucket) => bucket.counted);
  const hidden = days.some((day) => day.hidden);
  const table = {
    columns: ["Day", ...stacked.map((bucket) => bucket.label), ...(hidden ? ["Hidden together"] : [])],
    rows: days.map((day) => ({ label: formatDay(day.date, true), cells: [...stacked.map((bucket) => formatShown(day.values[bucket.id])), ...(hidden ? [formatShown(day.hidden || null)] : [])] })),
  };
  return (
    <Block id="sources" title="Sources" description={windowText(dashboard.website) ?? undefined}
      empty={dashboard.website.status !== "ok" ? dashboard.website.message : null}
      limits={<>Download clicks only: installs carry no source.{!comparable && (dashboard.website.noComparison
        ? <> {dashboard.website.noComparison}</>
        : <> Change per source: shown once both periods start on or after {formatDay(recordedSince, true)}.</>)}</>}
      more={<>A download&apos;s source is its link&apos;s campaign tags, or else the site the visitor came from, which clemii.com passes to its download links (from {formatDay(recordedSince, true)}). A download without either that started on an article counts as Articles; the rest (earlier downloads, and visitors who ask not to be tracked) is Source unknown. The sources add up to the download clicks. A source with 1 to 4 shows as &lt;5, and more are hidden, smallest first, until the hidden ones are two or more adding up to 5 or more (Hidden together in the table). A share is shown only from 20 clicks.</>}
      actions={<DataTable compact label="Downloads by source per day" columns={table.columns} rows={table.rows} />}>
      <BarListHeader label="Source" columns={[...(comparable ? [{ label: "Change", className: "w-16" }] : []), { label: "Clicks", className: "w-12" }]} />
      <ul className="flex flex-col gap-1" aria-label="Sources, most download clicks first">
        {ranked.map((bucket) => (
          <BarRow key={bucket.id} data-source={bucket.id} fill={bucket.counted ? fillOf(bucket.value, max) : 0} label={bucket.label}>
            {bucket.counted ? (
              <>
                {bucket.share !== null && <span className="tabular text-xs text-muted-foreground">{formatPercent(bucket.share)}</span>}
                {comparable && <span className="flex w-16 justify-end"><Change change={bucket.change} /></span>}
                <Value>{formatShown(bucket.value)}</Value>
              </>
            ) : <span className="text-xs text-muted-foreground">Not counted yet</span>}
          </BarRow>
        ))}
      </ul>
    </Block>
  );
}

function Campaigns({ dashboard }: { dashboard: Dashboard }) {
  const { campaigns, comparable } = dashboard.sources;
  const rows = campaigns.slice(0, 8);
  const max = maxOf(rows.map((row) => row.downloads));
  return (
    <Block id="campaigns" title="Campaigns and links" description={windowText(dashboard.website) ?? undefined}
      empty={dashboard.website.status !== "ok" ? dashboard.website.message : rows.length ? null : "No tagged link or referring site in these days."}
      limits="Download clicks by link, campaign or referring site; the eight with the most."
      more="A row is a tracked go.clemii.com link, a campaign's tags, or a site visitors came from (hover a row for its tags). Email links reach one reader each, so their clicks follow the <5 rule; other links are public placements and show exact totals. Changes follow the same rule as sources.">
      <BarListHeader label="Link or site" columns={[...(comparable ? [{ label: "Change", className: "w-16" }] : []), { label: "Clicks", className: "w-12" }]} />
      <ul className="flex flex-col gap-1" aria-label="Campaigns, links and sites, most download clicks first">
        {rows.map((row) => (
          <BarRow key={[row.source, row.medium, row.campaign, row.content].join("/")} fill={fillOf(row.downloads, max)}
            label={<span title={[row.source, row.medium, row.campaign, row.content].filter(Boolean).join(" · ")}>{row.link ?? (row.campaign ? `${row.source} / ${row.campaign}` : row.source)}</span>}>
            {comparable && <span className="flex w-16 justify-end"><Change change={row.change} /></span>}
            <Value>{formatShown(row.downloads)}</Value>
          </BarRow>
        ))}
      </ul>
    </Block>
  );
}

function Posts({ dashboard }: { dashboard: Dashboard }) {
  const { rows, window, message } = dashboard.posts;
  const max = maxOf(rows.map((post) => post.downloads));
  return (
    <Block id="posts" title="Posts" description={window ? formatCounted(window, dashboard.website.period, "US Pacific days") : undefined} empty={rows.length ? null : message}
      limits="Download clicks that started on a post's pages, tagged or not."
      more="Page views from every source. A download from another page after reading a post counts for that page. Per 100 views (in the table) is shown only from 20 page views."
      actions={rows.length ? <DataTable compact label="Posts, downloads and views" columns={["Post", "Views", "Downloads", "Per 100 views"]}
        rows={rows.map((post) => ({ label: post.title, cells: [formatShown(post.pageviews), formatShown(post.downloads), post.perHundred === null ? "–" : post.perHundred.toFixed(1)] }))} /> : undefined}>
      <BarListHeader label="Post" columns={[{ label: "Views", className: "w-12" }, { label: "Clicks", className: "w-12" }]} />
      <ol className="flex flex-col gap-1" aria-label="Posts, most downloads first">
        {rows.map((post) => (
          <BarRow key={post.postId} fill={fillOf(post.downloads, max)} label={post.title}>
            <Value className="font-normal text-muted-foreground">{formatShown(post.pageviews)}</Value>
            <Value>{formatShown(post.downloads)}</Value>
          </BarRow>
        ))}
      </ol>
    </Block>
  );
}

/** One order per version: Installs' order (newest first), then versions only update downloads have. */
function versionOrder(dashboard: Dashboard) {
  return [...dashboard.installs.versions, ...dashboard.updates.versions].filter((version, index, all) => all.indexOf(version) === index);
}

function Versions({ dashboard }: { dashboard: Dashboard }) {
  const { shares } = dashboard.versions;
  // The latest day with shares, and that day's installs per version.
  const latest = shares.at(-1);
  const installsThatDay = latest ? dashboard.installs.days.find((day) => day.date === latest.date) : undefined;
  const seen = new Set(shares.flatMap((day) => Object.keys(day.shares)));
  const order = versionOrder(dashboard);
  const versions = [...order.filter((version) => seen.has(version)), ...[...seen].filter((version) => !order.includes(version))];
  const listed = latest ? versions.filter((version) => latest.shares[version] !== undefined || installsThatDay?.byVersion[version] !== undefined) : [];
  const basisOf = (date: string) => basisOn(dashboard.counter, date);
  const mixed = new Set(shares.map((day) => basisOf(day.date))).size > 1;
  return (
    <Block id="versions" title="Versions" description={latest ? `${formatDay(latest.date, true)}, a ${basisOf(latest.date)} day: the latest day with shares.` : windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : latest ? null : "No day with 5 or more installs yet."}
      limits="Share of the latest day's active installs per version; nobody is followed from one version to the next."
      more="Days with fewer than 5 installs have no shares, and a count hidden under the <5 rule has no share. Every release before alpha 17 reports 0.1.0, so its Macs are Other versions; versions outside the release catalog are Other. The table has every day's shares."
      actions={<DataTable compact label="Share of installs per version, per day" columns={["Day", ...versions.map(versionLabel)]}
        rows={shares.map((day) => ({ label: mixed ? `${formatDay(day.date, true)} (${basisOf(day.date)})` : formatDay(day.date, true), cells: versions.map((version) => formatShare(day.shares[version] ?? null)) }))} />}>
      <BarListHeader label={latest ? `Version, ${formatDay(latest.date)}` : "Version"} columns={[{ label: "Macs", className: "w-12" }]} />
      <ul className="flex flex-col gap-1" aria-label="Versions, newest first">
        {listed.map((version) => {
          const share = latest!.shares[version];
          return (
            <BarRow key={version} data-version={version} fill={share ?? 0} label={versionLabel(version)}>
              {share !== undefined && <span className="tabular text-xs text-muted-foreground">{formatShare(share)}</span>}
              <Value>{formatShown(installsThatDay?.byVersion[version] ?? null)}</Value>
            </BarRow>
          );
        })}
      </ul>
    </Block>
  );
}

/** Why a share at day 1, 3 or 7 is a dash: the rule in server/kpis.ts (shareOnOrNewer). */
const shareLeftOut = "that day the installs on it, or on older versions, were 1 to 4 (the share would give them away), or fewer than 5 installs checked in, or the day is not counted yet.";

const milestoneText = (milestone: Dashboard["versions"]["releases"][number]["to50"]) =>
  milestone.status === "reached" ? `${milestone.days} ${milestone.days === 1 ? "day" : "days"}`
    : milestone.status === "not_yet" ? "not yet" : milestone.status === "before_counting" ? "earlier" : "no data";

function UpdateSpeed({ dashboard }: { dashboard: Dashboard }) {
  const { releases } = dashboard.versions;
  // One grid for the header and every row, so the columns line up and the release keeps its room.
  const row = "grid grid-cols-[minmax(4.5rem,1fr)_repeat(2,4.5rem)] items-center gap-x-3 sm:grid-cols-[minmax(4.5rem,1fr)_repeat(3,3.5rem)_repeat(2,4.5rem)]";
  const cell = "tabular text-right whitespace-nowrap";
  return (
    <Block id="update-speed" title="Update speed" description={windowText(dashboard.counter) ?? undefined}
      empty={dashboard.counter.status !== "ok" ? dashboard.counter.message : releases.length ? null : "No release in these days yet."}
      limits="Share of active installs on a release or newer, and the days until half and nine in ten are."
      more={`Day 1, 3 and 7 are days after the release day; a newer version counts as on it. A share shown as – was left out: ${shareLeftOut} Days to 50% and 90% count from the release day; 'earlier' means it was reached before the counter's first day.`}>
      <div className={cn(row, "pb-1.5 text-xs font-medium text-muted-foreground")} aria-hidden>
        <span>Release</span>
        <span className={cn(cell, "hidden sm:inline")}>Day 1</span><span className={cn(cell, "hidden sm:inline")}>Day 3</span><span className={cn(cell, "hidden sm:inline")}>Day 7</span>
        <span className={cell}>To 50%</span><span className={cell}>To 90%</span>
      </div>
      <ul className="flex flex-col" aria-label="Releases, newest first">
        {releases.map((release) => (
          <li key={release.version} data-release={release.version} className={cn(row, "min-h-11 border-b border-panel-ring py-1.5 text-sm last:border-0")}>
            <span className="grid min-w-0 leading-tight">
              <span className="truncate font-medium">{versionLabel(release.version)}</span>
              <span className="truncate text-xs text-muted-foreground">{formatDay(release.date)}</span>
            </span>
            {(["d1", "d3", "d7"] as const).map((key) => (
              <span key={key} className={cn(cell, "hidden sm:inline")}>
                {release.shares[key] === null ? <span title={`Left out: ${shareLeftOut}`} className="cursor-help text-muted-foreground">–</span> : formatShare(release.shares[key])}
              </span>
            ))}
            <span className={cell}>{milestoneText(release.to50)}</span>
            <span className={cell}>{milestoneText(release.to90)}</span>
          </li>
        ))}
      </ul>
    </Block>
  );
}
