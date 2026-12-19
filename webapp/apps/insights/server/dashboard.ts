// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard for one range: reads the CMS and the update counter, then
// computes every block from their daily totals (kpis.ts). A source that fails
// or has nothing yet leaves its blocks empty with the reason; the others still show.
import type { CmsClient, CmsDaily, CmsLink } from "./cms";
import type { CounterClient, CounterDaily } from "./counter";
import { addDays, basisOn, basisOver, daysOf, lastCompleteDay, lengthOf, previousOf, type Day, type Window, type WindowBasis } from "./days";
import {
  align, change, impactAround, installsByVersion, updatesByVersion, kAnonymity, partsUnder, kpi, leadingSources, maxLagDays, noKpi, pacificPart, perHundred, rateOver, series, shareOf, shown,
  sourceBuckets, sourcesComparable, sourcesRecorded, sourcesRecordedSince, suppressRow, sourceLabels, sourcesOfDay, updateSpeed, type Aligned, type Coverage, type Kpi, type Release, type Series, type Shown, type SourceBucket,
} from "./kpis";
import type { Dashboard } from "./schema";

export type Sources = { cms: CmsClient; counter: CounterClient | null; releases: readonly Release[] };

const notConfigured = "No data yet: counting starts when the update counter is live.";
/** How many versions the installs chart draws on their own; the rest are Other. */
const drawnVersions = 6;

/** A source's days: the counted ones the blocks sum (window), within the whole period the charts show (period). */
function status(days: { basis: WindowBasis; pacificSince: Day | null }, state: Dashboard["website"]["status"], message: string | null, aligned: Aligned | null, coverage: Coverage): Dashboard["website"] {
  return {
    status: state, message, dayBasis: days.basis, pacificSince: days.pacificSince, window: aligned?.counted ?? null, previousWindow: aligned?.comparable ? aligned.previousCounted : null,
    period: aligned?.current ?? null, lagDays: aligned?.lagDays ?? 0, coverage, noComparison: aligned?.noComparison ?? null,
  };
}

/** No day of the period was counted, although the source has counted others. */
const noCountedDay = "No numbers for these days: none of them was counted.";

const minDay = (a: Day, b: Day) => (a < b ? a : b);

/**
 * What a row's hidden cells add up to, when its total is shown: the total
 * minus the shown cells, which anyone can work out from the table anyway.
 * Drawn as one "hidden" part, so bars reach the total; suppressRow makes it
 * two or more counts adding up to 5 or more, so it gives no small count away.
 */
function hiddenRest(total: Shown | number | null, row: Shown[]) {
  if (typeof total !== "number" || !row.some((value) => value === "<5" || value === "hidden")) return 0;
  return Math.max(0, total - row.reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0));
}
/**
 * A daily total split by version: the versions with the most over the period
 * are drawn (at most drawnVersions), newest first so every chart and table
 * lists them in one order, and the rest are Other. Each day is a row
 * suppressed together, as its parts add up to the day's total, which is shown.
 */
function versionRows(byDay: Map<Day, Map<string, number>>, total: Series, window: Window | undefined, releases: Release[]) {
  const totals = new Map<string, number>();
  for (const [date, versions] of byDay) {
    if (!window || date < window.from || date > window.to) continue;
    for (const [version, count] of versions) totals.set(version, (totals.get(version) ?? 0) + count);
  }
  const buildOf = (version: string) => releases.find((release) => release.version === version)?.build ?? -1;
  const drawn = [...totals].filter(([version, count]) => version !== "other" && count > 0).sort((a, b) => b[1] - a[1]).slice(0, drawnVersions)
    .map(([version]) => version).sort((a, b) => buildOf(b) - buildOf(a));
  const columns = [...drawn, "other"];
  /** A day's counts per drawn version and Other; unknown when the day was not counted. */
  const dayRow = (date: Day) => {
    if (total.on(date) === null) return columns.map(() => null);
    const versions = byDay.get(date) ?? new Map<string, number>();
    const other = [...versions].filter(([version]) => !drawn.includes(version)).reduce((sum, [, count]) => sum + count, 0);
    return columns.map((version) => (version === "other" ? other : versions.get(version) ?? 0));
  };
  /** Every day of the period with its total as the KPI shows it (already suppressed) and its versions suppressed as a row. */
  const days = (shownKpi: Kpi) => {
    const dayTotals = new Map(shownKpi.days.map((day) => [day.date, day.value]));
    return window ? daysOf(window).map((date) => {
      const dayTotal = dayTotals.get(date) ?? null;
      const row = partsUnder(dayTotal, suppressRow(dayRow(date)));
      return { date, total: dayTotal, byVersion: Object.fromEntries(columns.map((version, index) => [version, row[index]!])), hidden: hiddenRest(dayTotal, row) };
    }) : [];
  };
  return { columns, dayRow, days };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");

export async function buildDashboard(sources: Sources, range: Window, now: Date): Promise<Dashboard> {
  // Both periods and the days a lagging source may move back.
  const span = { from: addDays(previousOf(range).from, -maxLagDays), to: range.to };
  const [cmsDaily, counterDaily, annotations] = await Promise.allSettled([
    sources.cms.daily(span.from, span.to),
    // At least a year of the counter, so update speed sees each recent release from its first day.
    sources.counter ? sources.counter.daily(minDay(span.from, addDays(range.to, -365)), span.to) : Promise.resolve(null),
    sources.cms.annotations(),
  ]);
  const website = websiteBlocks(cmsDaily.status === "fulfilled" ? cmsDaily.value : null, cmsDaily.status === "rejected" ? errorText(cmsDaily.reason) : null, range, span);
  const counter = counterBlocks(sources, counterDaily.status === "fulfilled" ? counterDaily.value : null, counterDaily.status === "rejected" ? errorText(counterDaily.reason) : null, range, now);
  const posts = await postBlock(sources.cms, website.aligned);
  const campaigns = await campaignBlock(sources.cms, cmsDaily.status === "fulfilled" ? cmsDaily.value : null, website.aligned, website.sources.comparable);
  const shownAnnotations = annotations.status === "fulfilled" ? annotations.value.map(({ id, date, title, createdBy }) => ({ id, date, title, createdBy })) : [];
  const k = { ...website.kpis, ...counter.kpis };
  return {
    range: { from: range.from, to: range.to, days: lengthOf(range), previous: previousOf(range) },
    generatedAt: now.toISOString(),
    website: website.status,
    counter: counter.status,
    kpis: {
      pageviews: k.pageviews, downloadClicks: k.downloadClicks, filesDelivered: k.filesDelivered, installs: k.installs, updates: k.updates,
      uniqueDownloads: noKpi("Not counted yet: unique downloads at clemii.com/download come with the website's next counting step."),
    },
    funnel: funnel(k, website.series, counter.series, website.aligned, counter.aligned, counter.pacificSince),
    sources: { ...website.sources, campaigns },
    deliveries: deliveries(k, counter.aligned, counter.pacificSince),
    installs: counter.installs,
    updates: counter.updates,
    versions: counter.versions,
    posts,
    annotations: shownAnnotations,
    impacts: website.impacts(shownAnnotations),
  };
}

function websiteBlocks(daily: CmsDaily | null, failure: string | null, range: Window, span: Window) {
  const coverage: Coverage = { from: daily?.coverage.from ?? null, to: daily?.coverage.to ?? null };
  const aligned = daily ? align(range, coverage) : null;
  const message = failure ? `The CMS did not answer: ${failure}` : !aligned ? "No numbers from the website yet: the CMS has not imported a day." : aligned.counted ? null : noCountedDay;
  const pageviews = series(daily?.days.map((row) => ({ date: row.date, value: row.pageviews })) ?? [], coverage);
  const downloads = series(daily?.days.map((row) => ({ date: row.date, value: row.downloads })) ?? [], coverage);
  const empty = message ?? "No numbers for these days yet.";
  // Downloads by source per day, adding up to the day's downloads.
  const perDay = new Map<Day, Record<SourceBucket, number>>();
  if (daily) {
    for (const date of new Set(daily.days.map((row) => row.date))) {
      const total = daily.days.find((row) => row.date === date)!.downloads;
      perDay.set(date, sourcesOfDay(total, daily.pageTypes.filter((row) => row.date === date), daily.attributedDownloads.filter((row) => row.date === date)));
    }
  }
  const bucketSeries = (bucket: SourceBucket) => series([...perDay].map(([date, counts]) => ({ date, value: counts[bucket] })), coverage);
  const clicksKpi = kpi(downloads, aligned, "sum", empty);
  const dayClicks = new Map(clicksKpi.days.map((day) => [day.date, day.value]));
  // The sources add up to the downloads, which are shown: each period and each day is suppressed as a row.
  const counted: SourceBucket[] = [...sourceBuckets];
  // Over the same counted days as the clicks, so they add up to them; the period before only when it compares like for like.
  const sums = (window: Window | null | undefined) => counted.map((id) => (window ? bucketSeries(id).sum(window) : null));
  const current = sums(aligned?.counted);
  const previous = sums(aligned?.comparable ? aligned.previousCounted : null);
  const currentShown = suppressRow(current);
  const previousShown = suppressRow(previous);
  // Per-source changes only when both periods were recorded with the page's source (sourcesComparable).
  const comparable = Boolean(aligned?.comparable) && sourcesComparable(aligned?.previousCounted);
  const buckets = sourceBuckets.map((id) => {
    const index = counted.indexOf(id);
    if (index < 0) return { id, label: sourceLabels[id], value: null, previous: null, change: null, counted: false, share: null };
    const hidden = currentShown[index] === "hidden" || previousShown[index] === "hidden";
    return {
      id, label: sourceLabels[id], value: currentShown[index]!, previous: previousShown[index]!,
      change: comparable ? change(current[index]!, previous[index]!, hidden) : null, counted: true, share: shareOf(currentShown[index]!, clicksKpi.value),
    };
  });
  const days = aligned ? daysOf(aligned.current).map((date) => {
    const values = partsUnder(dayClicks.get(date) ?? null, suppressRow(counted.map((id) => bucketSeries(id).on(date))));
    return { date, values: Object.fromEntries(counted.map((id, index) => [id, values[index]!])), hidden: hiddenRest(dayClicks.get(date) ?? null, values) };
  }) : [];
  return {
    aligned,
    status: status({ basis: "US Pacific", pacificSince: null }, failure ? "error" : aligned?.counted ? "ok" : "no_data", message, aligned, coverage),
    series: { pageviews, downloads },
    kpis: { pageviews: kpi(pageviews, aligned, "sum", empty), downloadClicks: clicksKpi },
    sources: { buckets, days, comparable, recorded: sourcesRecorded(aligned?.counted), recordedSince: sourcesRecordedSince, ...leadingSources(buckets, clicksKpi.value, sourcesRecorded(aligned?.counted)) },
    /** Before and after each annotation in the period, within the days fetched and counted. */
    impacts: (annotations: Array<{ id: string; date: Day }>) => {
      if (!aligned || !coverage.from || !coverage.to) return [];
      const first = coverage.from > span.from ? coverage.from : span.from;
      const last = coverage.to < span.to ? coverage.to : span.to;
      return annotations.filter((annotation) => annotation.date >= aligned.current.from && annotation.date <= aligned.current.to).map((annotation) => ({
        annotationId: annotation.id,
        downloadClicks: impactAround(downloads, annotation.date, first, last),
        pageviews: impactAround(pageviews, annotation.date, first, last),
      }));
    },
  };
}

function counterBlocks(sources: Sources, daily: CounterDaily | null, failure: string | null, range: Window, now: Date) {
  const releases = [...sources.releases];
  const last = lastCompleteDay(now);
  const pacificSince = daily?.pacificSince ?? null;
  const coverage: Coverage = { from: daily?.countingSince ?? null, to: daily?.countingSince ? (last < range.to ? last : range.to) : null };
  const aligned = daily ? align(range, coverage) : null;
  const message = !sources.counter ? notConfigured : failure ? `The update counter did not answer: ${failure}` : !aligned ? "No data yet: the update counter has not counted a day." : aligned.counted ? null : noCountedDay;
  const state = !sources.counter ? "not_configured" as const : failure ? "error" as const : aligned?.counted ? "ok" as const : "no_data" as const;
  const rows = (kind: string) => (daily?.days ?? []).filter((row) => row.kind === kind);
  const checks = rows("appcast_check");
  const installs = series(checks.map((row) => ({ date: row.day, value: row.count })), coverage);
  const dmg = series(rows("dmg").map((row) => ({ date: row.day, value: row.count })), coverage);
  const empty = message ?? "No numbers for these days yet.";
  const byDay = installsByVersion(checks.map((row) => ({ day: row.day, version: row.version, count: row.count })), releases);
  const window = aligned?.current;
  const byVersion = versionRows(byDay, installs, window, releases);
  const columns = byVersion.columns;
  const dayRow = byVersion.dayRow;
  const installsKpi = kpi(installs, aligned, "average", empty);
  const installDays = byVersion.days(installsKpi);
  // Update downloads started: ZIP and delta, by the release they update to. DMGs are new installs or reinstalls, not updates.
  const updateRows = (daily?.days ?? []).flatMap((row) => (row.kind === "zip" || row.kind === "delta" ? [{ ...row, kind: row.kind }] : []));
  const updates = series(updateRows.map((row) => ({ date: row.day, value: row.count })), coverage);
  const updatesKpi = kpi(updates, aligned, "sum", empty);
  const updatesBy = versionRows(updatesByVersion(updateRows, releases), updates, window, releases);
  // Shares only of the counts that are shown: a hidden count's share would give it back.
  const shares = window ? daysOf(window).flatMap((date) => {
    const counts = dayRow(date);
    const total = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
    if (total < kAnonymity) return [];
    const row = suppressRow(counts);
    const rest = hiddenRest(total, row);
    return [{ date, shares: Object.fromEntries(columns.flatMap((version, index) => (typeof row[index] === "number" && row[index] ? [[version, (row[index] as number) / total]] : []))), hidden: rest ? rest / total : 0 }];
  }) : [];
  const lastCounted = coverage.to ?? last;
  // Releases the counter could have seen, newest first.
  const speed = releases.filter((release) => release.date <= lastCounted).reverse().slice(0, 8)
    .map((release) => updateSpeed(release, byDay, releases, coverage.from, lastCounted));
  return {
    aligned,
    pacificSince,
    status: status({ basis: aligned ? basisOver(aligned.current, pacificSince) : daily ? basisOn(last, pacificSince) : "US Pacific", pacificSince }, state, message, aligned, coverage),
    series: { dmg },
    kpis: { filesDelivered: kpi(dmg, aligned, "sum", empty), installs: installsKpi, updates: updatesKpi },
    installs: { versions: columns, days: installDays },
    updates: { versions: updatesBy.columns, days: updatesBy.days(updatesKpi) },
    versions: { shares, releases: speed },
  };
}

/**
 * The funnel: each step's KPI over its own counted days, and each rate only
 * over the days both of its steps counted (rateOver), so a step counted on
 * fewer days never reads as a drop. The counter's days are US Pacific days
 * from pacificSince, UTC days before it: clicks to files covers only its US
 * Pacific days, so a UTC day is never set against a US Pacific one.
 */
function funnel(kpis: Record<"pageviews" | "downloadClicks" | "filesDelivered" | "installs", Kpi>, website: { pageviews: Series; downloads: Series }, counter: { dmg: Series },
  websiteAligned: Aligned | null, counterAligned: Aligned | null, pacificSince: Day | null): Dashboard["funnel"] {
  const websiteDays = websiteAligned?.counted ?? null;
  const counterDays = counterAligned?.counted ?? null;
  const counterPacific = pacificPart(counterDays, pacificSince);
  const counterBasis = (window: Window | null): WindowBasis => (window ? basisOver(window, pacificSince) : basisOn("9999-12-31", pacificSince));
  return [
    { id: "pageviews", label: "Page views", value: kpis.pageviews.value, source: "website", window: kpis.pageviews.window, dayBasis: "US Pacific", basis: "Every page view on clemii.com (Umami)", fromPrevious: null },
    { id: "downloadClicks", label: "Download clicks", value: kpis.downloadClicks.value, source: "website", window: kpis.downloadClicks.window, dayBasis: "US Pacific", basis: "Clicks on Download, repeats included",
      fromPrevious: { ...rateOver(website.pageviews, websiteDays, website.downloads, websiteDays, { base: "US Pacific", part: "US Pacific" }), note: "per 100 page views" } },
    { id: "filesDelivered", label: "Files downloaded", value: kpis.filesDelivered.value, source: "counter", window: kpis.filesDelivered.window, dayBasis: counterBasis(kpis.filesDelivered.window), basis: "The app's disk image from updates.clemii.com",
      fromPrevious: { ...rateOver(website.downloads, websiteDays, counter.dmg, counterPacific ?? counterDays, { base: "US Pacific", part: counterPacific ? "US Pacific" : "UTC" }), note: "per 100 clicks (direct links to the file count too)" } },
    { id: "installs", label: "Active installs", value: kpis.installs.value, source: "counter", window: kpis.installs.window, dayBasis: counterBasis(kpis.installs.window), basis: "Macs that checked for updates, average per counted day",
      fromPrevious: { perHundred: null, window: null, missing: null, note: "No rate: active installs are every Mac running clemii, not only new ones" } },
  ];
}

/**
 * Files and installs per counter day, as their KPIs show them (already
 * suppressed), so no chart shows a day the KPI hides. Download clicks (US
 * Pacific days) join them only on the counter's US Pacific days: on its UTC
 * days (before its switch) they are null, so no date sets a US Pacific count
 * beside a UTC one.
 */
function deliveries(kpis: { downloadClicks: Kpi; filesDelivered: Kpi; installs: Kpi }, counterWindow: Aligned | null, pacificSince: Day | null): Dashboard["deliveries"] {
  const window = counterWindow?.current;
  if (!window) return [];
  const byDate = (kpi: Kpi) => new Map(kpi.days.map((day) => [day.date, day.value]));
  const [clicks, dmg, installs] = [byDate(kpis.downloadClicks), byDate(kpis.filesDelivered), byDate(kpis.installs)];
  return daysOf(window).map((date) => {
    const dayBasis = basisOn(date, pacificSince);
    return { date, dayBasis, clicks: dayBasis === "US Pacific" ? clicks.get(date) ?? null : null, dmg: dmg.get(date) ?? null, installs: installs.get(date) ?? null };
  });
}

async function postBlock(cms: CmsClient, aligned: Aligned | null): Promise<Dashboard["posts"]> {
  if (!aligned?.counted) return { window: null, rows: [], message: aligned ? noCountedDay : "No numbers from the website yet." };
  try {
    const blog = await cms.blog(aligned.counted.from, 3650, aligned.counted.to);
    if (!blog.trafficCounted || !blog.from || !blog.to) return { window: null, rows: [], message: "The blog's page views and downloads are not counted for these days yet." };
    const rows = blog.posts.filter((post) => (post.downloads ?? 0) > 0 || (post.pageviews ?? 0) > 0)
      .sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0) || (b.pageviews ?? 0) - (a.pageviews ?? 0)).slice(0, 10)
      .map((post) => ({ postId: post.postId, title: post.title, pageviews: shown(post.pageviews), downloads: shown(post.downloads), perHundred: perHundred(shown(post.downloads), shown(post.pageviews)) }));
    return { window: { from: blog.from, to: blog.to }, rows, message: rows.length ? null : "No post had a visit in these days." };
  } catch (error) {
    return { window: null, rows: [], message: `The CMS did not answer: ${errorText(error)}` };
  }
}

async function campaignBlock(cms: CmsClient, daily: CmsDaily | null, aligned: Aligned | null, comparable: boolean): Promise<Dashboard["sources"]["campaigns"]> {
  if (!daily || !aligned?.counted) return [];
  const current = aligned.counted;
  // The period before only when it compares like for like, on its counted days.
  const previous = aligned.comparable ? aligned.previousCounted : null;
  const sums = new Map<string, { source: string; medium: string; campaign: string; content: string; downloads: number; before: number }>();
  // Tagged links and referring sites; direct downloads are their own source above.
  for (const row of daily.attributedDownloads) {
    const now = row.date >= current.from && row.date <= current.to;
    const before = Boolean(previous && row.date >= previous.from && row.date <= previous.to);
    if ((!now && !before) || row.channel === "direct") continue;
    const key = [row.source, row.medium, row.campaign, row.content].join("\n");
    const sum = sums.get(key) ?? { source: row.source, medium: row.medium, campaign: row.campaign, content: row.content, downloads: 0, before: 0 };
    if (now) sum.downloads += row.downloads;
    else sum.before += row.downloads;
    sums.set(key, sum);
  }
  let links: CmsLink[] = [];
  try { links = (await cms.links(current.from, 3650, true, current.to)).links; } catch { /* named without links */ }
  const previousComplete = previous !== null;
  return [...sums.values()].filter((row) => row.downloads > 0).sort((a, b) => b.downloads - a.downloads).slice(0, 20).map(({ before, ...row }) => ({
    ...row, downloads: shown(row.downloads),
    previous: previousComplete ? shown(before) : null,
    change: comparable && previousComplete ? change(row.downloads, before) : null,
    link: links.find((link) => link.source === row.source && link.medium === row.medium && link.campaign === row.campaign && link.content === row.content)?.name ?? null,
  }));
}
