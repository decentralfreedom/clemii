// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Every number the dashboard shows, computed from daily totals only (PRD:
// privacy-first usage counts, sections 3 and 4). Pure functions, so each rule
// is tested on its own:
// - A count of 1 to 4 is shown as "<5" (k-anonymity, App Store Connect's
//   threshold); 0 stays 0, since it describes nobody.
// - The change to the previous period is the difference first; a percentage
//   only from a base of 20, and none when either side is hidden as "<5"
//   (the difference would give the hidden number away).
// - A period is compared only with complete days: each source's window ends
//   on its last complete day, and a day outside what a source has counted is
//   unknown, never 0.
// - A total covers the counted days of the period (the period clamped to what
//   the source has counted) and is labelled with exactly those days. It is
//   compared with the period before only like for like: when both were
//   counted on the same number of days; otherwise the reason is given.
import { addDays, daysBetween, daysOf, lengthOf, previousOf, type Day, type DayBasis, type Window } from "./days";

export const kAnonymity = 5;
export const percentBase = 20;
/** How far a source may lag behind the range's end before the range moves back with it (import delays). */
export const maxLagDays = 3;

/**
 * A count as the dashboard may show it: the number, "<5" for 1 to 4,
 * "hidden" for a larger count hidden only so that a "<5" beside it cannot be
 * worked out from their total (suppressRow), or null for unknown.
 */
export type Shown = number | "<5" | "hidden" | null;

export function shown(value: number | null | undefined): Shown {
  if (value === null || value === undefined) return null;
  return value > 0 && value < kAnonymity ? "<5" : value;
}

/**
 * Counts that add up to a total the dashboard shows (the days of a period,
 * the sources of the downloads, the versions of a day's installs). 1 to 4
 * become "<5". The hidden ones together must not be worked out either (the
 * total minus the rest): so more counts are hidden, smallest first, until
 * at least two are hidden and they add up to 5 or more. This is
 * complementary suppression, as statistics offices publish tables.
 */
export function suppressRow(values: Array<number | null>): Shown[] {
  const row = values.map(shown);
  const hiddenSum = () => values.reduce<number>((sum, value, index) => sum + (row[index] === "<5" || row[index] === "hidden" ? value ?? 0 : 0), 0);
  const hiddenCount = () => row.filter((value) => value === "<5" || value === "hidden").length;
  while (hiddenCount() > 0 && (hiddenCount() < 2 || hiddenSum() < kAnonymity)) {
    let smallest = -1;
    row.forEach((value, index) => {
      if (typeof value === "number" && value > 0 && (smallest < 0 || value < (row[smallest] as number))) smallest = index;
    });
    if (smallest < 0) break;
    row[smallest] = "hidden";
  }
  return row;
}

/**
 * The parts of a day (its versions, its sources) under the day's total as
 * shown. The days are suppressed together across the period, the parts per
 * day: when the day's total is hidden or "<5", its parts must not add it
 * back up, so every part that is a number above 0 becomes "hidden" too.
 */
export function partsUnder(total: Shown, parts: Shown[]): Shown[] {
  if (total === null || typeof total === "number") return parts;
  return parts.map((part) => (typeof part === "number" && part > 0 ? "hidden" : part));
}

/** A count for a chart: the number, or null when unknown or hidden. */
export const toPlot = (value: Shown) => (typeof value === "number" ? value : null);

export type Change = { delta: number; percent: number | null };

/** The change between two counts; none when either is unknown or hidden (the difference would give it away). */
export function change(current: number | null, previous: number | null, hidden = false): Change | null {
  if (current === null || previous === null || hidden) return null;
  if (shown(current) === "<5" || shown(previous) === "<5") return null;
  return { delta: current - previous, percent: previous >= percentBase ? Math.round(((current - previous) / previous) * 1000) / 10 : null };
}

/** The days a source has counted: from its first to its last complete day. */
export type Coverage = { from: Day | null; to: Day | null };

export type Aligned = {
  /** The whole period, every day of which the charts show (a day outside coverage as a gap). */
  current: Window;
  previous: Window;
  /** Days the windows moved back because the source has not counted the range's last days yet. */
  lagDays: number;
  /** The days of the period the source counted (the period clamped to its coverage), or null when it counted none. */
  counted: Window | null;
  previousCounted: Window | null;
  /** Whether the two periods compare like for like: each was counted on the same number of days. */
  comparable: boolean;
  /** Why the periods are not compared, in words for the owner; null when they are, or when this period has no counted day. */
  noComparison: string | null;
};

/** The days of a window inside a coverage, or null when there are none. */
export function clamp(window: Window, coverage: Coverage): Window | null {
  if (!coverage.from || !coverage.to) return null;
  const from = window.from > coverage.from ? window.from : coverage.from;
  const to = window.to < coverage.to ? window.to : coverage.to;
  return from <= to ? { from, to } : null;
}

/** The days both windows hold, or null. */
export const overlap = (a: Window | null, b: Window | null) => (a && b ? clamp(a, b) : null);

const dayCount = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

/**
 * The period to show for one source and the one before it. Both keep the
 * range's length; they end on the source's last complete day when it lags
 * the range by at most maxLagDays, so the comparison always has whole days.
 * A period that starts before counting began (or ends after it stopped) is
 * counted on its counted days only; it is compared with the period before
 * only when that was counted on as many days.
 */
export function align(range: Window, coverage: Coverage): Aligned | null {
  if (!coverage.from || !coverage.to || coverage.to < coverage.from) return null;
  const lag = Math.max(0, daysBetween(coverage.to, range.to));
  const end = lag > 0 && lag <= maxLagDays ? coverage.to : range.to;
  const current = { from: addDays(end, 1 - lengthOf(range)), to: end };
  const previous = previousOf(current);
  const counted = clamp(current, coverage);
  const previousCounted = clamp(previous, coverage);
  const days = counted ? lengthOf(counted) : 0;
  const previousDays = previousCounted ? lengthOf(previousCounted) : 0;
  const comparable = days > 0 && days === previousDays;
  const noComparison = comparable || !counted ? null
    : !previousCounted ? (coverage.from > previous.to ? "No comparison: the previous period was before counting started." : "No comparison: no day of the previous period was counted.")
      : previousDays < days ? `No comparison: only ${previousDays} of the previous period's ${dayCount(lengthOf(previous))} were counted.`
        : `No comparison: this period was counted on ${dayCount(days)}, the one before on ${previousDays}.`;
  return { current, previous, lagDays: daysBetween(end, range.to), counted, previousCounted, comparable, noComparison };
}

/** A day-to-value lookup that knows which days were counted: inside coverage a missing day is 0, outside it unknown. */
export function series(rows: Array<{ date: Day; value: number }>, coverage: Coverage) {
  const byDay = new Map<Day, number>();
  for (const row of rows) byDay.set(row.date, (byDay.get(row.date) ?? 0) + row.value);
  const counted = (day: Day) => Boolean(coverage.from && coverage.to && day >= coverage.from && day <= coverage.to);
  return {
    on: (day: Day): number | null => (counted(day) ? byDay.get(day) ?? 0 : null),
    /** The sum over a window, or null unless every day of it was counted. */
    sum(window: Window): number | null {
      let total = 0;
      for (const day of daysOf(window)) {
        const value = counted(day) ? byDay.get(day) ?? 0 : null;
        if (value === null) return null;
        total += value;
      }
      return total;
    },
  };
}
export type Series = ReturnType<typeof series>;

export type Point = { date: Day; value: Shown };

/** One KPI over the current period and the one before. */
export type Kpi = {
  value: Shown;
  previous: Shown;
  change: Change | null;
  /** The days the value covers: the period's counted days. */
  window: Window | null;
  /** The days the previous value covers; null when the periods are not compared. */
  previousWindow: Window | null;
  /** The whole period, which `days` covers; wider than `window` when counting started (or stopped) inside it. */
  period: Window | null;
  /** Why there is no number, in words for the owner; null when there is one. */
  missing: string | null;
  /** Why there is a number but no comparison (the periods were counted on different numbers of days); null otherwise. */
  noComparison: string | null;
  /** Each day of the period and, aligned by position, of the one before, suppressed as a row (suppressRow); a day not counted is null. */
  days: Point[];
  previousDays: Point[];
};

export const noKpi = (missing: string): Kpi => ({ value: null, previous: null, change: null, window: null, previousWindow: null, period: null, missing, noComparison: null, days: [], previousDays: [] });

/** The days of a window, suppressed together: their sum is the KPI's number. */
function suppressedDays(data: Series, window: Window): Point[] {
  const dates = daysOf(window);
  const values = suppressRow(dates.map((date) => data.on(date)));
  return dates.map((date, index) => ({ date, value: values[index]! }));
}

/**
 * A KPI that sums a daily series over the period's counted days, or averages
 * it per counted day (installs: a day's total, never linked across days).
 * The period before is measured only when it compares like for like.
 */
export function kpi(data: Series, aligned: Aligned | null, mode: "sum" | "average" = "sum", unavailable = "No numbers for these days yet."): Kpi {
  if (!aligned || !aligned.counted) return noKpi(unavailable);
  const measure = (window: Window | null) => {
    const total = window ? data.sum(window) : null;
    return total === null || !window ? null : mode === "sum" ? total : Math.round(total / lengthOf(window));
  };
  const current = measure(aligned.counted);
  const previous = aligned.comparable ? measure(aligned.previousCounted) : null;
  return {
    value: shown(current), previous: shown(previous), change: change(current, previous),
    window: aligned.counted, previousWindow: aligned.comparable ? aligned.previousCounted : null, period: aligned.current,
    missing: current === null ? unavailable : null,
    noComparison: aligned.noComparison,
    days: suppressedDays(data, aligned.current),
    // Not compared, not drawn: a partly counted period before would read as a comparison.
    previousDays: aligned.comparable ? suppressedDays(data, aligned.previous) : daysOf(aligned.previous).map((date) => ({ date, value: null })),
  };
}

// Downloads by source --------------------------------------------------------

export const sourceBuckets = ["producthunt", "search", "direct", "articles", "other", "unknown"] as const;
export type SourceBucket = (typeof sourceBuckets)[number];
export const sourceLabels: Record<SourceBucket, string> = {
  producthunt: "Product Hunt", search: "Search", direct: "Direct", articles: "Articles", other: "Other sources", unknown: "Source unknown",
};

/** A download whose source the CMS knows: a tagged link's tags, or the source its download link carried (via). */
type AttributedDownload = { date: Day; pageType: string; channel: string; source: string; downloads: number };
type PageTypeDay = { date: Day; pageType: string; downloads: number };

/** Which bucket a download with a known source counts in: Product Hunt (tagged or the site), search, direct, else other sources. */
export function bucketOfAttributed(row: { source: string; channel: string }): SourceBucket {
  if (row.source === "producthunt" || row.source === "producthunt.com") return "producthunt";
  if (row.channel === "organicSearch" || row.channel === "paidSearch") return "search";
  if (row.channel === "direct") return "direct";
  return "other";
}

/**
 * A day's downloads by source, adding up to the day's downloads. A download
 * whose source the CMS knows (campaign tags first, else the source its link
 * carried, `via`, PRD R4) counts there; one without, that started on an
 * article, counts for articles; the rest is unknown (downloads before `via`
 * existed, and visitors who ask not to be tracked).
 */
export function sourcesOfDay(total: number, pageTypes: PageTypeDay[], attributed: AttributedDownload[]) {
  const counts = Object.fromEntries(sourceBuckets.map((bucket) => [bucket, 0])) as Record<SourceBucket, number>;
  let attributedOnPosts = 0;
  for (const row of attributed) {
    counts[bucketOfAttributed(row)] += row.downloads;
    if (row.pageType === "post") attributedOnPosts += row.downloads;
  }
  const onPosts = pageTypes.filter((row) => row.pageType === "post").reduce((sum, row) => sum + row.downloads, 0);
  counts.articles = Math.max(0, onPosts - attributedOnPosts);
  const known = sourceBuckets.filter((bucket) => bucket !== "unknown").reduce((sum, bucket) => sum + counts[bucket], 0);
  counts.unknown = Math.max(0, total - known);
  return counts;
}

// Installs, versions and update speed ----------------------------------------

export type Release = { version: string; build: number; date: Day };

/** A version as the update check names it, matched to the release catalog; anything else is "other". */
export function releaseOf(version: string, releases: Release[]) {
  return releases.find((release) => release.version === version || String(release.build) === version);
}

export type VersionDay = { day: Day; version: string; count: number };

/** Per day, each catalog version's installs; unknown versions are summed as "other". */
export function installsByVersion(rows: VersionDay[], releases: Release[]) {
  const days = new Map<Day, Map<string, number>>();
  for (const row of rows) {
    const name = releaseOf(row.version, releases)?.version ?? "other";
    const day = days.get(row.day) ?? new Map<string, number>();
    day.set(name, (day.get(name) ?? 0) + row.count);
    days.set(row.day, day);
  }
  return days;
}

/**
 * The release an update download brings a Mac to, matched by build number
 * (builds only ever increase): a ZIP's file name ends in its build
 * (`0.1.0-alpha.17-build.26`), a delta names the build it updates to first
 * (`26-23`: to 26 from 23). Builds released as hush carry a `hush-` prefix. A
 * build the release catalog does not hold, `other` or anything else is
 * undefined, and counts as Other versions.
 */
export function updateTargetOf(kind: "zip" | "delta", version: string, releases: Release[]) {
  const name = version.startsWith("hush-") ? version.slice(5) : version;
  const build = kind === "zip" ? /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[a-z]{1,10}\.\d{1,4})?-build\.(\d{1,6})$/.exec(name)?.[1] : /^(\d{1,6})-\d{1,6}$/.exec(name)?.[1];
  return build === undefined ? undefined : releases.find((release) => release.build === Number(build));
}

/** Per day, each catalog version's update downloads (ZIP and delta) by the release they update to; the rest are summed as "other". */
export function updatesByVersion(rows: Array<VersionDay & { kind: "zip" | "delta" }>, releases: Release[]) {
  const days = new Map<Day, Map<string, number>>();
  for (const row of rows) {
    const name = updateTargetOf(row.kind, row.version, releases)?.version ?? "other";
    const day = days.get(row.day) ?? new Map<string, number>();
    day.set(name, (day.get(name) ?? 0) + row.count);
    days.set(row.day, day);
  }
  return days;
}

/** The share of a day's installs on a release or a newer one (by build); null when the day has fewer than 5 installs, or the part on it or the rest is 1 to 4. */
export function shareOnOrNewer(day: Map<string, number> | undefined, release: Release, releases: Release[], protect = true) {
  if (!day) return null;
  let total = 0;
  let onIt = 0;
  for (const [version, count] of day) {
    total += count;
    const known = releases.find((candidate) => candidate.version === version);
    if (known && known.build >= release.build) onIt += count;
  }
  // A share whose part or rest is 1 to 4 would give that count back with the day's total.
  if (total < kAnonymity || (protect && (shown(onIt) === "<5" || shown(total - onIt) === "<5"))) return null;
  return onIt / total;
}

export type Milestone = { days: number | null; status: "reached" | "not_yet" | "before_counting" | "no_data" };

export type ReleaseSpeed = {
  version: string;
  date: Day;
  /** The share on this release or newer 1, 3, 7 and 14 days after it shipped; null when unknown. */
  shares: Record<"d1" | "d3" | "d7" | "d14", number | null>;
  to50: Milestone;
  to90: Milestone;
};

/**
 * How fast installs moved to a release: for each share (50% and 90%), the
 * days from its release day to the first day at least that share of the
 * installs that checked in ran it or a newer version. A release older than
 * the counter's first day that already had that share then is
 * "before_counting": when it got there is unknown.
 */
export function updateSpeed(release: Release, byDay: Map<Day, Map<string, number>>, releases: Release[], countingSince: Day | null, lastDay: Day): ReleaseSpeed {
  // Shown shares keep their part and rest at 5 or more; the milestones show only a number of days, so they read every day of 5 or more installs.
  const shareOn = (day: Day, protect = true) => (countingSince && day >= countingSince && day <= lastDay ? shareOnOrNewer(byDay.get(day), release, releases, protect) : null);
  const milestone = (target: number): Milestone => {
    if (!countingSince || countingSince > lastDay) return { days: null, status: "no_data" };
    const start = release.date > countingSince ? release.date : countingSince;
    let seen = false;
    for (let day = start; day <= lastDay; day = addDays(day, 1)) {
      const share = shareOn(day, false);
      if (share === null) continue;
      if (share >= target) {
        // Reached on the first counted day after the release shipped before counting began: when is unknown.
        if (!seen && release.date < countingSince) return { days: null, status: "before_counting" };
        return { days: daysBetween(release.date, day), status: "reached" };
      }
      seen = true;
    }
    return { days: null, status: seen ? "not_yet" : "no_data" };
  };
  return {
    version: release.version, date: release.date,
    shares: { d1: shareOn(addDays(release.date, 1)), d3: shareOn(addDays(release.date, 3)), d7: shareOn(addDays(release.date, 7)), d14: shareOn(addDays(release.date, 14)) },
    to50: milestone(0.5), to90: milestone(0.9),
  };
}

// What a marketer reads first: shares, the leading source, before and after an annotation

/**
 * The day downloads began to carry their page's source (`via`, PRD R4, #282).
 * Before it only tagged links had a source and the rest was Source unknown,
 * so a source's change across that day would show when recording began, not
 * a change in traffic: per-source changes need both periods on or after it.
 */
export const sourcesRecordedSince: Day = "2026-12-18";

/** Whether a period's sources were recorded on every day of it: it starts on or after sourcesRecordedSince. */
export const sourcesRecorded = (window: Window | null | undefined) => Boolean(window && window.from >= sourcesRecordedSince);

/** Whether per-source changes compare like with like: the period before (and so the one after it) was recorded in full. */
export const sourcesComparable = (previous: Window | null | undefined) => sourcesRecorded(previous);

/** A part's share of a shown total, as a fraction: only when both are numbers and the total is at least 20, so a share never gives a small count back. */
export function shareOf(part: Shown, total: Shown): number | null {
  if (typeof part !== "number" || typeof total !== "number" || total < percentBase) return null;
  return part / total;
}

/** Per 100 of a base (downloads per 100 page views): only from a base of 20 and a shown part. */
export function perHundred(part: Shown, base: Shown): number | null {
  const share = shareOf(part, base);
  return share === null ? null : Math.round(share * 1000) / 10;
}

export type Rate = { perHundred: number | null; window: Window | null; missing: string | null };

/** Why there is no rate between a US Pacific step and a UTC step. */
export const noRateAcrossDayBases = "No rate: different day boundaries (US Pacific and UTC)";

/**
 * One funnel step per 100 of the step before, over only the days both steps
 * counted (their counted windows' overlap), from a base of 20 and a shown
 * part. Only within one day basis: a US Pacific day and the UTC day of the
 * same date are different hours, so a rate across the two would set one
 * against the other as if they were the same day; there is none. The update
 * counter's days are UTC days before its switch and US Pacific days from it
 * (pacificPart), so a rate from website days to counter days covers only the
 * counter's US Pacific days.
 */
export function rateOver(base: Series, baseWindow: Window | null, part: Series, partWindow: Window | null, bases: { base: DayBasis; part: DayBasis }): Rate {
  if (bases.base !== bases.part) return { perHundred: null, window: null, missing: noRateAcrossDayBases };
  const window = overlap(baseWindow, partWindow);
  if (!window) return { perHundred: null, window: null, missing: baseWindow && partWindow ? "No rate: the two steps have no counted day in common" : "No rate: one of the two steps is not counted yet" };
  const bottom = shown(base.sum(window));
  const top = shown(part.sum(window));
  const perHundredValue = perHundred(top, bottom);
  return {
    perHundred: perHundredValue, window,
    missing: perHundredValue !== null ? null : typeof bottom !== "number" || bottom < percentBase ? "No rate: the step before is under 20" : "No rate: this step is under 5",
  };
}

/** The US Pacific days of a counted window: from `pacificSince` on, or none when it has none (or every day is UTC). */
export function pacificPart(window: Window | null, pacificSince: Day | null): Window | null {
  if (!window || pacificSince === null || window.to < pacificSince) return null;
  return { from: window.from > pacificSince ? window.from : pacificSince, to: window.to };
}

type Ranked = { id: SourceBucket; label: string; value: Shown; change: Change | null };

/**
 * The source that brought the most downloads, and the one that rose the most:
 * never Source unknown, never a hidden or "<5" count, a top source only when
 * the period's sources were recorded on every day of it (before that, every
 * untagged download counts as Articles or Source unknown, so a "top" source
 * would show when recording began), and a rise only where the periods
 * compare like with like (a bucket's change is null otherwise). Source
 * unknown is returned too, so a reader sees how much has no source at all.
 */
export function leadingSources(buckets: Ranked[], total: Shown, recorded: boolean) {
  const known = buckets.filter((bucket) => bucket.id !== "unknown" && typeof bucket.value === "number" && bucket.value >= kAnonymity);
  const top = recorded ? [...known].sort((a, b) => (b.value as number) - (a.value as number))[0] : undefined;
  const rise = known.filter((bucket) => bucket.change && bucket.change.delta > 0).sort((a, b) => b.change!.delta - a.change!.delta)[0];
  const pick = (bucket: Ranked | undefined) => (bucket ? { id: bucket.id, label: bucket.label, value: bucket.value, share: shareOf(bucket.value, total), change: bucket.change } : null);
  const unknown = buckets.find((bucket) => bucket.id === "unknown" && typeof bucket.value === "number" && bucket.value > 0);
  return { top: pick(top), rise: pick(rise), unknown: pick(unknown) };
}

export type Impact = { days: number; before: { window: Window; value: Shown }; after: { window: Window; value: Shown }; change: Change | null };

/**
 * Before and after a day (an annotation): the same number of days on each
 * side, from the day itself on, at most `span` and only as many as were
 * fetched and counted on both sides (`first` to `last`). Null unless both
 * sides were counted in full.
 */
export function impactAround(data: Series, date: Day, first: Day, last: Day, span = 7): Impact | null {
  const days = Math.min(span, daysBetween(date, last) + 1, daysBetween(first, date));
  if (days < 1) return null;
  const before = { from: addDays(date, -days), to: addDays(date, -1) };
  const after = { from: date, to: addDays(date, days - 1) };
  const valueBefore = data.sum(before);
  const valueAfter = data.sum(after);
  if (valueBefore === null || valueAfter === null) return null;
  return { days, before: { window: before, value: shown(valueBefore) }, after: { window: after, value: shown(valueAfter) }, change: change(valueAfter, valueBefore) };
}
