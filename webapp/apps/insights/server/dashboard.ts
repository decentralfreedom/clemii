// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard for one range: reads the CMS and the update counter, then
// computes every block from their daily totals (kpis.ts). A source that fails
// or has nothing yet leaves its blocks empty with the reason; the others still show.
import type { CmsClient, CmsDaily, CmsLink } from "./cms";
import type { CounterClient, CounterDaily } from "./counter";
import { addDays, daysOf, lastCompleteUtcDay, lengthOf, previousOf, type Day, type Window } from "./days";
import {
  align, change, installsByVersion, kAnonymity, kpi, maxLagDays, noKpi, percentBase, plotted, series, shown, sourceBuckets,
  sourceLabels, sourcesOfDay, updateSpeed, type Aligned, type Coverage, type Release, type SourceBucket,
} from "./kpis";
import type { Dashboard } from "./schema";

export type Sources = { cms: CmsClient; counter: CounterClient | null; releases: readonly Release[] };

const notConfigured = "No data yet: counting starts when the update counter is live.";
/** How many versions the installs chart draws on their own; the rest are Other. */
const drawnVersions = 6;

function status(dayBasis: "US Pacific" | "UTC", state: Dashboard["website"]["status"], message: string | null, aligned: Aligned | null, coverage: Coverage): Dashboard["website"] {
  return { status: state, message, dayBasis, window: aligned?.current ?? null, previousWindow: aligned?.previous ?? null, lagDays: aligned?.lagDays ?? 0, coverage };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");

export async function buildDashboard(sources: Sources, range: Window, now: Date): Promise<Dashboard> {
  // Both periods and the days a lagging source may move back.
  const span = { from: addDays(previousOf(range).from, -maxLagDays), to: range.to };
  const [cmsDaily, counterDaily, annotations] = await Promise.allSettled([
    sources.cms.daily(span.from, span.to),
    sources.counter ? sources.counter.daily(span.from, span.to) : Promise.resolve(null),
    sources.cms.annotations(),
  ]);
  const website = websiteBlocks(cmsDaily.status === "fulfilled" ? cmsDaily.value : null, cmsDaily.status === "rejected" ? errorText(cmsDaily.reason) : null, range);
  const counter = counterBlocks(sources, counterDaily.status === "fulfilled" ? counterDaily.value : null, counterDaily.status === "rejected" ? errorText(counterDaily.reason) : null, range, now);
  const posts = await postBlock(sources.cms, website.aligned);
  const campaigns = await campaignBlock(sources.cms, cmsDaily.status === "fulfilled" ? cmsDaily.value : null, website.aligned);
  const k = { ...website.kpis, ...counter.kpis };
  return {
    range: { from: range.from, to: range.to, days: lengthOf(range), previous: previousOf(range) },
    generatedAt: now.toISOString(),
    website: website.status,
    counter: counter.status,
    kpis: {
      pageviews: k.pageviews, downloadClicks: k.downloadClicks, filesDelivered: k.filesDelivered, installs: k.installs,
      uniqueDownloads: noKpi("Not counted yet: unique downloads at clemii.com/download come with the website's next counting step (PRD R3)."),
    },
    funnel: funnel(k.pageviews.value, k.downloadClicks.value, k.filesDelivered.value, k.installs.value, website.status, counter.status),
    sources: { ...website.sources, campaigns },
    deliveries: deliveries(website.raw, counter.raw, website.aligned, counter.aligned),
    installs: counter.installs,
    versions: counter.versions,
    posts,
    annotations: annotations.status === "fulfilled" ? annotations.value.map(({ id, date, title, createdBy }) => ({ id, date, title, createdBy })) : [],
  };
}

function websiteBlocks(daily: CmsDaily | null, failure: string | null, range: Window) {
  const coverage: Coverage = { from: daily?.coverage.from ?? null, to: daily?.coverage.to ?? null };
  const aligned = daily ? align(range, coverage) : null;
  const message = failure ? `The CMS did not answer: ${failure}` : aligned ? null : "No numbers from the website yet: the CMS has not imported a day.";
  const pageviews = series(daily?.days.map((row) => ({ date: row.date, value: row.pageviews })) ?? [], coverage);
  const downloads = series(daily?.days.map((row) => ({ date: row.date, value: row.downloads })) ?? [], coverage);
  const empty = message ?? "No numbers for these days yet.";
  // Downloads by source per day, adding up to the day's downloads.
  const perDay = new Map<Day, Record<SourceBucket, number>>();
  if (daily) {
    for (const date of new Set(daily.days.map((row) => row.date))) {
      const total = daily.days.find((row) => row.date === date)!.downloads;
      perDay.set(date, sourcesOfDay(total, daily.pageTypes.filter((row) => row.date === date), daily.taggedDownloads.filter((row) => row.date === date)));
    }
  }
  const bucketSeries = (bucket: SourceBucket) => series([...perDay].map(([date, counts]) => ({ date, value: counts[bucket] })), coverage);
  const buckets = sourceBuckets.map((id) => {
    const data = bucketSeries(id);
    const counted = id !== "direct";
    const current = aligned?.currentComplete ? data.sum(aligned.current) : null;
    const previous = aligned?.previousComplete ? data.sum(aligned.previous) : null;
    return { id, label: sourceLabels[id], value: counted ? shown(current) : null, previous: counted ? shown(previous) : null, change: counted ? change(current, previous) : null, counted };
  });
  const days = aligned ? daysOf(aligned.current).map((date) => ({
    date, values: Object.fromEntries(sourceBuckets.filter((id) => id !== "direct").map((id) => [id, plotted(bucketSeries(id).on(date))])),
  })) : [];
  return {
    aligned,
    raw: { downloads },
    status: status("US Pacific", failure ? "error" : aligned ? "ok" : "no_data", message, aligned, coverage),
    kpis: { pageviews: kpi(pageviews, aligned, "sum", empty), downloadClicks: kpi(downloads, aligned, "sum", empty) },
    sources: { buckets, days },
  };
}

function counterBlocks(sources: Sources, daily: CounterDaily | null, failure: string | null, range: Window, now: Date) {
  const releases = [...sources.releases];
  const last = lastCompleteUtcDay(now);
  const coverage: Coverage = { from: daily?.countingSince ?? null, to: daily?.countingSince ? (last < range.to ? last : range.to) : null };
  const aligned = daily ? align(range, coverage) : null;
  const message = !sources.counter ? notConfigured : failure ? `The update counter did not answer: ${failure}` : aligned ? null : "No data yet: the update counter has not counted a day.";
  const state = !sources.counter ? "not_configured" as const : failure ? "error" as const : aligned ? "ok" as const : "no_data" as const;
  const rows = (kind: string) => (daily?.days ?? []).filter((row) => row.kind === kind);
  const checks = rows("appcast_check");
  const installs = series(checks.map((row) => ({ date: row.day, value: row.count })), coverage);
  const dmg = series(rows("dmg").map((row) => ({ date: row.day, value: row.count })), coverage);
  const empty = message ?? "No numbers for these days yet.";
  const byDay = installsByVersion(checks.map((row) => ({ day: row.day, version: row.version, count: row.count })), releases);
  const window = aligned?.current;
  // The versions drawn: most installs over the period first.
  const totals = new Map<string, number>();
  for (const [date, versions] of byDay) {
    if (!window || date < window.from || date > window.to) continue;
    for (const [version, count] of versions) totals.set(version, (totals.get(version) ?? 0) + count);
  }
  const drawn = [...totals].filter(([version]) => version !== "other").sort((a, b) => b[1] - a[1]).slice(0, drawnVersions).map(([version]) => version);
  const installDays = window ? daysOf(window).map((date) => {
    const versions = byDay.get(date);
    const byVersion: Record<string, number | null> = {};
    let other = 0;
    for (const [version, count] of versions ?? []) {
      if (drawn.includes(version)) byVersion[version] = plotted(count);
      else other += count;
    }
    for (const version of drawn) byVersion[version] ??= plotted(installs.on(date) === null ? null : 0);
    byVersion.other = plotted(installs.on(date) === null ? null : other);
    return { date, total: plotted(installs.on(date)), byVersion };
  }) : [];
  const shares = window ? daysOf(window).flatMap((date) => {
    const versions = byDay.get(date);
    const total = [...(versions ?? [])].reduce((sum, [, count]) => sum + count, 0);
    if (total < kAnonymity) return [];
    const day: Record<string, number> = {};
    let small = 0;
    for (const [version, count] of versions!) {
      if (count < kAnonymity || version === "other") small += count;
      else day[version] = count / total;
    }
    if (small) day.other = small / total;
    return [{ date, shares: day }];
  }) : [];
  const lastCounted = coverage.to ?? last;
  // Releases the counter could have seen, newest first.
  const speed = releases.filter((release) => release.date <= lastCounted).reverse().slice(0, 8)
    .map((release) => updateSpeed(release, byDay, releases, coverage.from, lastCounted));
  return {
    aligned,
    raw: { installs, dmg },
    status: status("UTC", state, message, aligned, coverage),
    kpis: { filesDelivered: kpi(dmg, aligned, "sum", empty), installs: kpi(installs, aligned, "average", empty) },
    installs: { versions: [...drawn, "other"], days: installDays },
    versions: { shares, releases: speed },
  };
}

function funnel(pageviews: Dashboard["kpis"]["pageviews"]["value"], clicks: typeof pageviews, files: typeof pageviews, installs: typeof pageviews, website: Dashboard["website"], counter: Dashboard["counter"]): Dashboard["funnel"] {
  const perHundred = (top: typeof pageviews, bottom: typeof pageviews) =>
    typeof top === "number" && typeof bottom === "number" && top >= percentBase ? Math.round((bottom / top) * 1000) / 10 : null;
  const days = (status: Dashboard["website"]) => (status.window ? `${status.window.from} to ${status.window.to}, ${status.dayBasis} days` : "no days yet");
  return [
    { id: "pageviews", label: "Page views", value: pageviews, basis: `Every page view on clemii.com (Umami), ${days(website)}`, fromPrevious: null },
    { id: "downloadClicks", label: "Download clicks", value: clicks, basis: `Clicks on Download, repeats included, ${days(website)}`,
      fromPrevious: { perHundred: perHundred(pageviews, clicks), note: "per 100 page views" } },
    { id: "filesDelivered", label: "Files delivered", value: files, basis: `Disk images (DMG) delivered, ${days(counter)}`,
      fromPrevious: { perHundred: perHundred(clicks, files), note: "per 100 clicks; other day boundaries, and direct links to the file count too" } },
    { id: "installs", label: "Installs checking in", value: installs, basis: `Macs that checked for updates, average per day, ${days(counter)}`,
      fromPrevious: { perHundred: null, note: "No rate: installs that check in are every Mac running clemii, not only new ones" } },
  ];
}

function deliveries(website: { downloads: ReturnType<typeof series> }, counter: { installs: ReturnType<typeof series>; dmg: ReturnType<typeof series> }, websiteWindow: Aligned | null, counterWindow: Aligned | null) {
  const window = counterWindow?.current ?? websiteWindow?.current;
  if (!window) return [];
  return daysOf(window).map((date) => ({ date, dmg: plotted(counter.dmg.on(date)), clicks: plotted(website.downloads.on(date)), installs: plotted(counter.installs.on(date)) }));
}

async function postBlock(cms: CmsClient, aligned: Aligned | null): Promise<Dashboard["posts"]> {
  if (!aligned) return { window: null, rows: [], message: "No numbers from the website yet." };
  try {
    const blog = await cms.blog(aligned.current.from, 3650, aligned.current.to);
    if (!blog.trafficCounted || !blog.from || !blog.to) return { window: null, rows: [], message: "The blog's page views and downloads are not counted for these days yet." };
    const rows = blog.posts.filter((post) => (post.downloads ?? 0) > 0 || (post.pageviews ?? 0) > 0)
      .sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0) || (b.pageviews ?? 0) - (a.pageviews ?? 0)).slice(0, 10)
      .map((post) => ({ postId: post.postId, title: post.title, pageviews: shown(post.pageviews), downloads: shown(post.downloads) }));
    return { window: { from: blog.from, to: blog.to }, rows, message: rows.length ? null : "No post had a visit in these days." };
  } catch (error) {
    return { window: null, rows: [], message: `The CMS did not answer: ${errorText(error)}` };
  }
}

async function campaignBlock(cms: CmsClient, daily: CmsDaily | null, aligned: Aligned | null): Promise<Dashboard["sources"]["campaigns"]> {
  if (!daily || !aligned) return [];
  const sums = new Map<string, { source: string; medium: string; campaign: string; content: string; downloads: number }>();
  for (const row of daily.taggedDownloads) {
    if (row.date < aligned.current.from || row.date > aligned.current.to) continue;
    const key = [row.source, row.medium, row.campaign, row.content].join("\n");
    const sum = sums.get(key) ?? { source: row.source, medium: row.medium, campaign: row.campaign, content: row.content, downloads: 0 };
    sum.downloads += row.downloads;
    sums.set(key, sum);
  }
  let links: CmsLink[] = [];
  try { links = (await cms.links(aligned.current.from, 3650, true, aligned.current.to)).links; } catch { /* named without links */ }
  return [...sums.values()].sort((a, b) => b.downloads - a.downloads).slice(0, 20).map((row) => ({
    ...row, downloads: shown(row.downloads),
    link: links.find((link) => link.source === row.source && link.medium === row.medium && link.campaign === row.campaign && link.content === row.content)?.name ?? null,
  }));
}
