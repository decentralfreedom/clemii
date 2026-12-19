// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-KPI: each rule behind the dashboard's numbers.
import { describe, expect, test } from "bun:test";
import { basisOn, basisOver, lastCompleteDay, pacificDay, previousOf } from "./days";
import {
  align, change, impactAround, installsByVersion, kpi, leadingSources, noRateAcrossDayBases, pacificPart, partsUnder, perHundred, rateOver, series, shareOf, shown, sourcesComparable, sourcesOfDay, sourcesRecorded, suppressRow, updatesByVersion, updateSpeed, updateTargetOf, type Release,
} from "./kpis";
import { presetRange } from "./ranges";

describe("week windows in US Pacific time", () => {
  test("the last complete day is yesterday in Los Angeles, whatever the server's zone", () => {
    // 08:30 UTC on the 18th is 00:30 on the 18th in Los Angeles (PST, UTC-8).
    expect(lastCompleteDay(new Date("2026-12-18T08:30:00Z"))).toBe("2026-12-17");
    // 07:59 UTC on the 18th is still the 17th there.
    expect(lastCompleteDay(new Date("2026-12-18T07:59:59Z"))).toBe("2026-12-16");
    // 00:30 in Berlin on the 19th is 15:30 on the 18th in Los Angeles.
    expect(lastCompleteDay(new Date("2026-12-19T00:30:00+01:00"))).toBe("2026-12-17");
    // Daylight saving time: Los Angeles is UTC-7 in summer, and the 23 and 25 hour days end at midnight too.
    expect(pacificDay(new Date("2027-07-15T06:59:59Z"))).toBe("2027-07-14");
    expect(pacificDay(new Date("2027-07-15T07:00:00Z"))).toBe("2027-07-15");
    expect(pacificDay(new Date("2027-03-15T06:59:59Z"))).toBe("2027-03-14");
    expect(pacificDay(new Date("2027-03-15T07:00:00Z"))).toBe("2027-03-15");
    expect(pacificDay(new Date("2027-11-08T07:59:59Z"))).toBe("2027-11-07");
    expect(pacificDay(new Date("2027-11-08T08:00:00Z"))).toBe("2027-11-08");
  });

  test("this week is the last 7 complete US Pacific days, last week the 7 before", () => {
    const week = presetRange("7d", new Date("2026-12-18T10:00:00Z"));
    expect(week).toEqual({ from: "2026-12-11", to: "2026-12-17" });
    expect(previousOf(week)).toEqual({ from: "2026-12-04", to: "2026-12-10" });
    // Across a month and a year.
    expect(presetRange("7d", new Date("2027-01-02T10:00:00Z"))).toEqual({ from: "2026-12-26", to: "2027-01-01" });
    expect(presetRange("30d", new Date("2026-12-18T10:00:00Z"))).toEqual({ from: "2026-11-18", to: "2026-12-17" });
  });

  test("a source that lags the range by up to 3 days moves both weeks back with it, keeping whole days", () => {
    const aligned = align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-11-21", to: "2026-12-16" });
    expect(aligned).toEqual({
      current: { from: "2026-12-10", to: "2026-12-16" }, previous: { from: "2026-12-03", to: "2026-12-09" },
      lagDays: 1, counted: { from: "2026-12-10", to: "2026-12-16" }, previousCounted: { from: "2026-12-03", to: "2026-12-09" },
      comparable: true, noComparison: null,
    });
    // Stopped long ago: the range stays, and none of its days is counted.
    expect(align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-11-01", to: "2026-12-01" })).toMatchObject({ lagDays: 0, counted: null, comparable: false, noComparison: null });
    // Counting started inside last week: last week has fewer counted days, so the weeks are not compared.
    expect(align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-12-05", to: "2026-12-17" })).toMatchObject({
      counted: { from: "2026-12-11", to: "2026-12-17" }, previousCounted: { from: "2026-12-05", to: "2026-12-10" }, comparable: false,
      noComparison: "No comparison: only 6 of the previous period's 7 days were counted.",
    });
    // A period before that is not compared is not drawn either.
    const partly = kpi(series([{ date: "2026-12-06", value: 30 }, { date: "2026-12-12", value: 40 }], { from: "2026-12-05", to: "2026-12-17" }),
      align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-12-05", to: "2026-12-17" }));
    expect(partly).toMatchObject({ value: 40, previous: null, change: null, previousWindow: null });
    expect(partly.previousDays.map((day) => day.value)).toEqual([null, null, null, null, null, null, null]);
    expect(align({ from: "2026-12-11", to: "2026-12-17" }, { from: null, to: null })).toBeNull();
  });
});

describe("a period that starts before counting began (production on 19 December 2026)", () => {
  // The last 30 days are 19 Nov to 18 Dec; the website counted from 21 Nov, the update counter only 18 Dec.
  const range = { from: "2026-11-19", to: "2026-12-18" };
  const website = { from: "2026-11-21", to: "2026-12-18" };
  const days = (from: string, to: string, value: (index: number) => number) =>
    Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 }, (_day, index) => ({ date: new Date(Date.parse(from) + index * 86_400_000).toISOString().slice(0, 10), value: value(index) }));

  test("the total covers the counted days, is labelled with them, and is not compared with the uncounted period before", () => {
    const aligned = align(range, website);
    expect(aligned).toMatchObject({ current: range, counted: website, previousCounted: null, comparable: false, noComparison: "No comparison: the previous period was before counting started." });
    const result = kpi(series(days("2026-11-21", "2026-12-18", () => 10), website), aligned);
    expect(result).toMatchObject({ value: 280, previous: null, change: null, window: website, previousWindow: null, period: range, missing: null });
    // The chart keeps the whole period: the two days before counting began are unknown, never 0.
    expect(result.days).toHaveLength(30);
    expect(result.days.slice(0, 3).map((day) => day.value)).toEqual([null, null, 10]);
  });

  test("installs are the average per counted day: one counted day is that day's number", () => {
    const counter = { from: "2026-12-18", to: "2026-12-18" };
    const result = kpi(series([{ date: "2026-12-18", value: 93 }], counter), align(range, counter), "average");
    expect(result).toMatchObject({ value: 93, window: counter, period: range, change: null, noComparison: "No comparison: the previous period was before counting started." });
  });

  test("a source with no counted day in the period keeps the no-data state", () => {
    const result = kpi(series([{ date: "2026-12-18", value: 93 }], { from: "2026-12-18", to: "2026-12-18" }),
      align({ from: "2026-11-01", to: "2026-11-14" }, { from: "2026-12-18", to: "2026-12-18" }), "sum", "No numbers for these days yet.");
    expect(result).toMatchObject({ value: null, window: null, missing: "No numbers for these days yet.", noComparison: null });
  });

  test("periods counted in full compare as before; one counted on fewer days is not compared, either way round", () => {
    const full = kpi(series(days("2026-10-01", "2026-12-18", () => 10), { from: "2026-10-01", to: "2026-12-18" }), align(range, { from: "2026-10-01", to: "2026-12-18" }));
    expect(full).toMatchObject({ value: 300, previous: 300, change: { delta: 0 }, window: range, previousWindow: { from: "2026-10-20", to: "2026-11-18" }, noComparison: null });
    // Counting stopped on 10 December: 22 counted days against 30 before.
    const stopped = align(range, { from: "2026-10-01", to: "2026-12-10" });
    expect(stopped).toMatchObject({ counted: { from: "2026-11-19", to: "2026-12-10" }, comparable: false, noComparison: "No comparison: this period was counted on 22 days, the one before on 30." });
  });

  test("a funnel rate covers only the days both steps counted, from a base of 20", () => {
    const pacific = { base: "US Pacific", part: "US Pacific" } as const;
    const views = series(days("2026-11-21", "2026-12-18", (index) => (index === 27 ? 40 : 10)), website);
    const lastDay = { from: "2026-12-18", to: "2026-12-18" };
    const clicks = series([{ date: "2026-12-18", value: 22 }], lastDay);
    // 22 clicks against the 40 page views of 18 December, not against all 310 page views since 21 November.
    expect(rateOver(views, website, clicks, lastDay, pacific)).toEqual({ perHundred: 55, window: lastDay, missing: null });
    expect(rateOver(series([{ date: "2026-12-18", value: 12 }], website), website, clicks, lastDay, pacific)).toMatchObject({ perHundred: null, missing: "No rate: the step before is under 20" });
    expect(rateOver(views, website, series([{ date: "2026-12-18", value: 3 }], lastDay), lastDay, pacific)).toMatchObject({ perHundred: null, missing: "No rate: this step is under 5" });
    expect(rateOver(views, { from: "2026-11-21", to: "2026-12-10" }, clicks, lastDay, pacific)).toMatchObject({ perHundred: null, window: null, missing: "No rate: the two steps have no counted day in common" });
    expect(rateOver(views, website, clicks, null, pacific)).toMatchObject({ perHundred: null, missing: "No rate: one of the two steps is not counted yet" });
  });

  test("no rate between a US Pacific step and a UTC step, whatever their numbers", () => {
    const clicks = series(days("2026-11-21", "2026-12-18", () => 40), website);
    const counter = { from: "2026-12-18", to: "2026-12-18" };
    const files = series([{ date: "2026-12-18", value: 22 }], counter);
    // Same date, other hours: 18 December in Los Angeles is not 18 December in UTC.
    expect(rateOver(clicks, website, files, counter, { base: "US Pacific", part: "UTC" })).toEqual({ perHundred: null, window: null, missing: noRateAcrossDayBases });
    expect(rateOver(files, counter, clicks, website, { base: "UTC", part: "US Pacific" })).toEqual({ perHundred: null, window: null, missing: noRateAcrossDayBases });
    expect(noRateAcrossDayBases).toBe("No rate: different day boundaries (US Pacific and UTC)");
  });
});

describe("the update counter's switch from UTC to US Pacific days", () => {
  const since = "2026-12-23";

  test("a day before the counter's first US Pacific day is a UTC day; a counter naming no basis counts UTC days only", () => {
    expect(basisOn("2026-12-22", since)).toBe("UTC");
    expect(basisOn("2026-12-23", since)).toBe("US Pacific");
    expect(basisOn("2027-06-01", null)).toBe("UTC");
    expect(basisOver({ from: "2026-12-16", to: "2026-12-22" }, since)).toBe("UTC");
    expect(basisOver({ from: "2026-12-20", to: "2026-12-26" }, since)).toBe("UTC, then US Pacific");
    expect(basisOver({ from: "2026-12-23", to: "2026-12-29" }, since)).toBe("US Pacific");
  });

  test("clicks to files covers only the counter's US Pacific days", () => {
    expect(pacificPart({ from: "2026-12-20", to: "2026-12-26" }, since)).toEqual({ from: "2026-12-23", to: "2026-12-26" });
    expect(pacificPart({ from: "2026-12-24", to: "2026-12-30" }, since)).toEqual({ from: "2026-12-24", to: "2026-12-30" });
    expect(pacificPart({ from: "2026-12-16", to: "2026-12-22" }, since)).toBeNull();
    expect(pacificPart({ from: "2026-12-24", to: "2026-12-30" }, null)).toBeNull();
    expect(pacificPart(null, since)).toBeNull();
    const clicks = series([{ date: "2026-12-21", value: 100 }, { date: "2026-12-23", value: 30 }, { date: "2026-12-24", value: 10 }], { from: "2026-12-20", to: "2026-12-26" });
    const files = series([{ date: "2026-12-21", value: 90 }, { date: "2026-12-23", value: 6 }, { date: "2026-12-24", value: 4 }], { from: "2026-12-20", to: "2026-12-26" });
    const week = { from: "2026-12-20", to: "2026-12-26" };
    // 10 files per 40 clicks from the 23rd on; the UTC day of the 21st (90 files) is not set against Pacific clicks.
    expect(rateOver(clicks, week, files, pacificPart(week, since), { base: "US Pacific", part: "US Pacific" }))
      .toEqual({ perHundred: 25, window: { from: "2026-12-23", to: "2026-12-26" }, missing: null });
  });
});

describe("the <5 rule", () => {
  test("1 to 4 is shown as <5; 0 and 5 and more as they are; unknown stays unknown", () => {
    expect([0, 1, 2, 3, 4, 5, 96].map(shown)).toEqual([0, "<5", "<5", "<5", "<5", 5, 96]);
    expect(shown(null)).toBeNull();
  });

  test("a KPI hides small days in its chart and its change when either side is hidden", () => {
    const data = series([{ date: "2026-12-10", value: 3 }, { date: "2026-12-11", value: 40 }], { from: "2026-12-01", to: "2026-12-17" });
    const result = kpi(data, align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-12-01", to: "2026-12-17" }));
    expect(result).toMatchObject({ value: 40, previous: "<5", change: null });
    expect(result.previousDays.find((point) => point.date === "2026-12-10")?.value).toBe("<5");
    expect(result.days[0]).toEqual({ date: "2026-12-11", value: 40 });
    // A counted day without numbers had none: 0, not unknown.
    expect(result.days[1]).toEqual({ date: "2026-12-12", value: 0 });
  });
});

describe("rows that add up to a shown total", () => {
  test("a single small count hides the smallest other count too, so the total cannot give it back", () => {
    expect(suppressRow([50, 3, 20, 0])).toEqual([50, "<5", "hidden", 0]);
    // Two small counts hide each other when together they are 5 or more.
    expect(suppressRow([50, 3, 2, 20])).toEqual([50, "<5", "<5", 20]);
    // Together under 5, they would be the total minus the rest: one more is hidden.
    expect(suppressRow([50, 2, 1, 20])).toEqual([50, "<5", "<5", "hidden"]);
    expect(suppressRow([50, 20, 0])).toEqual([50, 20, 0]);
    // Nothing else to hide: the total is the small count itself, which is hidden where it is shown.
    expect(suppressRow([3, 0, null])).toEqual(["<5", 0, null]);
  });

  test("a KPI's days are such a row: one small day hides another", () => {
    const rows = [{ date: "2026-12-11", value: 40 }, { date: "2026-12-12", value: 2 }, { date: "2026-12-13", value: 9 }];
    const result = kpi(series(rows, { from: "2026-12-01", to: "2026-12-17" }), align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-12-01", to: "2026-12-17" }));
    expect(result.value).toBe(51);
    expect(result.days.slice(0, 3).map((day) => day.value)).toEqual([40, "<5", "hidden"]);
  });

  test("a day hidden in the period's row hides its parts too, so they cannot add it back up", () => {
    // Days of 3 and 40 updates, 43 in all: the 40 is hidden to protect the 3, so its one version's 40 must not show either.
    const days = suppressRow([3, 40]);
    expect(days).toEqual(["<5", "hidden"]);
    expect(partsUnder(days[1]!, suppressRow([40, 0]))).toEqual(["hidden", 0]);
    expect(partsUnder(days[0]!, suppressRow([3, 0]))).toEqual(["<5", 0]);
    // A shown day keeps its parts as its own row suppressed them.
    expect(partsUnder(51, suppressRow([47, 4]))).toEqual(["hidden", "<5"]);
    expect(partsUnder(null, [null, null])).toEqual([null, null]);
  });
});

describe("the change to the previous period", () => {
  test("the difference always, a percentage only from a base of 20", () => {
    expect(change(30, 20)).toEqual({ delta: 10, percent: 50 });
    expect(change(30, 19)).toEqual({ delta: 11, percent: null });
    expect(change(5, 0)).toEqual({ delta: 5, percent: null });
    expect(change(0, 25)).toEqual({ delta: -25, percent: -100 });
    expect(change(21, 22)).toEqual({ delta: -1, percent: -4.5 });
  });

  test("none when either side is unknown or hidden", () => {
    expect(change(30, 25, true)).toBeNull();
    expect(change(30, null)).toBeNull();
    expect(change(null, 30)).toBeNull();
    expect(change(30, 4)).toBeNull();
    expect(change(2, 30)).toBeNull();
  });

  test("installs are a per-day average, never days linked into people", () => {
    const rows = ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]
      .map((date, index) => ({ date, value: 10 + index }));
    const result = kpi(series(rows, { from: "2026-12-11", to: "2026-12-17" }), align({ from: "2026-12-11", to: "2026-12-17" }, { from: "2026-12-11", to: "2026-12-17" }), "average");
    expect(result).toMatchObject({ value: 13, previous: null, change: null });
  });
});

describe("downloads by source", () => {
  test("a known source decides (tags, else the page's source), then articles, the rest is unknown, and all add up", () => {
    const counts = sourcesOfDay(120,
      [{ date: "2026-12-13", pageType: "post", downloads: 30 }, { date: "2026-12-13", pageType: "home", downloads: 90 }],
      [
        // Tagged links.
        { date: "2026-12-13", pageType: "home", channel: "organicSocial", source: "producthunt", downloads: 50 },
        { date: "2026-12-13", pageType: "post", channel: "organicSocial", source: "reddit", downloads: 5 },
        { date: "2026-12-13", pageType: "home", channel: "paidSearch", source: "google", downloads: 2 },
        // Untagged, with the source their link carried (via).
        { date: "2026-12-13", pageType: "home", channel: "organicSocial", source: "producthunt.com", downloads: 4 },
        { date: "2026-12-13", pageType: "post", channel: "organicSearch", source: "google.com", downloads: 6 },
        { date: "2026-12-13", pageType: "home", channel: "direct", source: "", downloads: 7 },
        { date: "2026-12-13", pageType: "home", channel: "referral", source: "github.io", downloads: 3 },
      ]);
    expect(counts).toEqual({ producthunt: 54, search: 8, direct: 7, articles: 19, other: 8, unknown: 24 });
    expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(120);
  });
});

describe("update speed (fixture)", () => {
  const releases: Release[] = [
    { version: "0.1.0-alpha.12", build: 20, date: "2026-11-20" },
    { version: "0.1.0-alpha.13", build: 21, date: "2026-12-01" },
    { version: "0.1.0-alpha.14", build: 23, date: "2026-12-10" },
  ];
  // 20 installs a day; alpha.14 grows from 2 to 20 over ten days, the rest stay on alpha.13.
  const rows = Array.from({ length: 11 }, (_day, index) => {
    const day = `2026-12-${String(10 + index).padStart(2, "0")}`;
    const onNew = Math.min(20, 2 + index * 2);
    return [{ day, version: "0.1.0-alpha.14", count: onNew }, { day, version: "0.1.0-alpha.13", count: 20 - onNew }];
  }).flat().filter((row) => row.count > 0);
  const byDay = installsByVersion(rows, releases);

  test("days to 50% and 90% count from the release day; shares at day 1, 3, 7", () => {
    const speed = updateSpeed(releases[2]!, byDay, releases, "2026-12-10", "2026-12-20");
    // Day 4: 10 of 20 = 50%. Day 8: 18 of 20 = 90%.
    expect(speed.to50).toEqual({ days: 4, status: "reached" });
    expect(speed.to90).toEqual({ days: 8, status: "reached" });
    // Day 1 has 4 on it and day 7 leaves 4 on older versions: those shares would give the 4 back, so they are not shown.
    expect(speed.shares).toEqual({ d1: null, d3: 0.4, d7: null, d14: null });
  });

  test("a newer version counts as on it; not reached is not yet; before counting began is unknown", () => {
    // Everyone runs alpha.13 or alpha.14 from the first counted day, after alpha.13 shipped: when is unknown.
    expect(updateSpeed(releases[1]!, byDay, releases, "2026-12-10", "2026-12-20").to50).toEqual({ days: null, status: "before_counting" });
    const early = updateSpeed(releases[2]!, byDay, releases, "2026-12-10", "2026-12-12");
    expect(early.to50).toEqual({ days: null, status: "not_yet" });
    expect(updateSpeed(releases[2]!, byDay, releases, null, "2026-12-20").to50).toEqual({ days: null, status: "no_data" });
  });

  test("days with fewer than 5 installs give no share, and unknown versions count as other", () => {
    const small = installsByVersion([{ day: "2026-12-11", version: "0.1.0-alpha.14", count: 3 }, { day: "2026-12-11", version: "9.9.9", count: 1 }], releases);
    expect([...small.get("2026-12-11")!]).toEqual([["0.1.0-alpha.14", 3], ["other", 1]]);
    expect(updateSpeed(releases[2]!, small, releases, "2026-12-11", "2026-12-11").to50.status).toBe("no_data");
  });
});

describe("update downloads by the release they update to", () => {
  const releases: Release[] = [
    { version: "0.1.0-alpha.13", build: 22, date: "2026-12-03" },
    { version: "0.1.0-alpha.14", build: 23, date: "2026-12-10" },
    { version: "0.1.0-alpha.17", build: 26, date: "2026-12-19" },
  ];
  const target = (kind: "zip" | "delta", version: string) => updateTargetOf(kind, version, releases)?.version;

  test("a ZIP by the build in its file name, a delta by the build it updates to", () => {
    expect(target("zip", "0.1.0-alpha.17-build.26")).toBe("0.1.0-alpha.17");
    expect(target("zip", "hush-0.1.0-alpha.13-build.22")).toBe("0.1.0-alpha.13");
    expect(target("zip", "0.1.0-build.23")).toBe("0.1.0-alpha.14");
    expect(target("delta", "26-23")).toBe("0.1.0-alpha.17");
    expect(target("delta", "hush-23-22")).toBe("0.1.0-alpha.14");
  });

  test("a build the catalog does not hold, other and anything malformed match no release", () => {
    expect(target("zip", "0.1.0-alpha.16-build.24")).toBeUndefined();
    expect(target("delta", "25-23")).toBeUndefined();
    for (const version of ["other", "0.1.0-alpha.17", "26", "26-", "latest", "0.1.0-alpha.17-build.26.zip"]) {
      expect(target("zip", version)).toBeUndefined();
      expect(target("delta", version)).toBeUndefined();
    }
  });

  test("ZIPs and deltas of a day add up per release; the rest is other", () => {
    const byDay = updatesByVersion([
      { day: "2026-12-19", kind: "delta", version: "26-23", count: 12 },
      { day: "2026-12-19", kind: "zip", version: "0.1.0-alpha.17-build.26", count: 3 },
      { day: "2026-12-19", kind: "delta", version: "25-23", count: 2 },
      { day: "2026-12-19", kind: "zip", version: "other", count: 1 },
    ], releases);
    expect([...byDay.get("2026-12-19")!]).toEqual([["0.1.0-alpha.17", 15], ["other", 3]]);
  });
});

describe("what a marketer reads first", () => {
  test("a share only from a base of 20 and a shown count; per 100 rounds to one decimal", () => {
    expect(shareOf(5, 20)).toBe(0.25);
    expect(shareOf(5, 19)).toBeNull();
    expect(shareOf("<5", 100)).toBeNull();
    expect(shareOf("hidden", 100)).toBeNull();
    expect(shareOf(0, 40)).toBe(0);
    expect(perHundred(38, 729)).toBe(5.2);
    expect(perHundred(3, 10)).toBeNull();
  });

  test("per-source changes compare like with like only from the day sources were recorded", () => {
    expect(sourcesComparable({ from: "2026-12-17", to: "2026-12-23" })).toBe(false);
    expect(sourcesComparable({ from: "2026-12-18", to: "2026-12-24" })).toBe(true);
    expect(sourcesComparable(null)).toBe(false);
    expect(sourcesRecorded({ from: "2026-12-18", to: "2026-12-18" })).toBe(true);
    expect(sourcesRecorded({ from: "2026-11-18", to: "2026-12-17" })).toBe(false);
  });

  test("the leading source is never Source unknown or a small count, and a rise needs a change", () => {
    const buckets = [
      { id: "producthunt" as const, label: "Product Hunt", value: 93, change: null },
      { id: "search" as const, label: "Search", value: 19, change: { delta: 12, percent: null } },
      { id: "direct" as const, label: "Direct", value: "<5" as const, change: null },
      { id: "unknown" as const, label: "Source unknown", value: 400, change: { delta: 300, percent: 300 } },
    ];
    // Source unknown is the largest bucket here: it is never the top source, and it is reported as such.
    const { top, rise, unknown } = leadingSources(buckets, 650, true);
    expect(top).toMatchObject({ id: "producthunt", value: 93 });
    expect(unknown).toMatchObject({ id: "unknown", value: 400 });
    expect(rise).toMatchObject({ id: "search", change: { delta: 12 } });
    expect(leadingSources(buckets.map((bucket) => ({ ...bucket, change: null })), 650, true).rise).toBeNull();
    // Before sources were recorded on every day of the period, no source is named the top one.
    expect(leadingSources(buckets, 650, false).top).toBeNull();
    expect(leadingSources([{ id: "search", label: "Search", value: 4, change: null }], 4, true)).toEqual({ top: null, rise: null, unknown: null });
    expect(leadingSources(buckets, 250, true).top?.share).toBe(0.372);
  });

  test("before and after an annotation: equal days on each side, only when both were counted in full", () => {
    const data = series([
      { date: "2026-12-10", value: 10 }, { date: "2026-12-11", value: 10 }, { date: "2026-12-12", value: 10 },
      { date: "2026-12-13", value: 50 }, { date: "2026-12-14", value: 30 },
    ], { from: "2026-12-01", to: "2026-12-14" });
    // Two days after the 13th were counted, so two against two.
    expect(impactAround(data, "2026-12-13", "2026-12-01", "2026-12-14")).toEqual({
      days: 2, before: { window: { from: "2026-12-11", to: "2026-12-12" }, value: 20 }, after: { window: { from: "2026-12-13", to: "2026-12-14" }, value: 80 },
      change: { delta: 60, percent: 300 },
    });
    // At most 7 a side; nothing before the first counted day.
    expect(impactAround(data, "2026-12-03", "2026-12-01", "2026-12-14")?.days).toBe(2);
    expect(impactAround(data, "2026-12-01", "2026-12-01", "2026-12-14")).toBeNull();
    // A day not counted on either side gives no comparison.
    expect(impactAround(series([], { from: "2026-12-12", to: "2026-12-14" }), "2026-12-13", "2026-12-01", "2026-12-14")).toBeNull();
    // Small sums are "<5" and give no change.
    expect(impactAround(series([{ date: "2026-12-12", value: 2 }, { date: "2026-12-13", value: 9 }], { from: "2026-12-01", to: "2026-12-14" }), "2026-12-13", "2026-12-12", "2026-12-13"))
      .toMatchObject({ days: 1, before: { value: "<5" }, after: { value: 9 }, change: null });
  });
});
