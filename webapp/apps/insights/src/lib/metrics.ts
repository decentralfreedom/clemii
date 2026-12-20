// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The headline KPIs: the website's in funnel order, then the app's (files,
// active installs, update downloads); the dashboard shows the app's first. What each counts, from which source and over which
// days, and its limits (short, then in full), in the words the headline numbers, the
// metric pages and the journey document use.
import type { Dashboard } from "./api";
import { formatDay } from "./format";

export type MetricId = keyof Dashboard["kpis"];

export const metrics: Array<{
  id: MetricId; title: string; unit?: string; source: "website" | "counter"; counts: string; limits: string; more: string;
  /** A daily number averaged over the period: the dashboard and its page also show its latest counted day. */
  latestDay?: boolean;
  /** Not counted yet: the dashboard leaves its number out instead of showing an empty one. */
  hideWhenEmpty?: boolean;
}> = [
  {
    id: "pageviews", title: "Page views", source: "website",
    counts: "Every page view on clemii.com.",
    limits: "Views, not visitors.",
    more: "Counted by Umami and imported by the CMS. Unique visitors are not imported: summed over days they would count a person once per day. Visitors who ask not to be tracked (Do Not Track, Global Privacy Control) are not counted.",
  },
  {
    id: "downloadClicks", title: "Download clicks", source: "website",
    counts: "Clicks on Download on clemii.com.",
    limits: "Clicks, not people or installs.",
    more: "Repeated clicks count again (up to 5 a minute), and a link checker counts unless Umami knows it as a bot.",
  },
  {
    id: "uniqueDownloads", title: "Unique downloads", source: "website", hideWhenEmpty: true,
    counts: "Downloads at clemii.com/download, the same visitor on the same day once.",
    limits: "Not counted yet.",
    more: "It needs the daily-salted count at clemii.com/download, the website's next counting step.",
  },
  {
    id: "filesDelivered", title: "Files downloaded", source: "counter",
    counts: "The app's disk image (DMG) downloaded from updates.clemii.com.",
    limits: "Files, not people.",
    more: "A retried or repeated download counts again, and direct links to the file count too.",
  },
  {
    id: "installs", title: "Active installs", unit: "per day on average", source: "counter", latestDay: true,
    counts: "Macs that checked for updates, once per Mac per day: each day's total, and the period's average per counted day.",
    limits: "Macs running clemii, new and old alike; before alpha 17 only after a manual check.",
    more: "Deduplicated per day: a Mac counts once a day, and days are never linked, so the period's figure is an average of days, not people. Builds before alpha 17 (19 December 2026) check only when someone chooses Check for Updates…, so Macs on them are missing until they update; from alpha 17 clemii checks once a day by itself (release notes of 0.1.0-alpha.17). Several Macs behind one network on one version count once; a Mac that changes network on a day can count twice. Only Macs where clemii ran and reached the update server are seen, and a reinstall looks like a new install. An update check carries no source, so installs cannot be split by channel.",
  },
  {
    id: "updates", title: "Updates", unit: "downloads started", source: "counter",
    counts: "Update downloads started (full ZIP or delta) from updates.clemii.com, summed per day.",
    limits: "Downloads started, not installs or Macs.",
    more: "A request counts when the update server delivers the file from its first byte, so a resumed download counts once; a retried or repeated download counts again. Within a day, repeats from one Mac are counted once only while the counter's memory of the day holds (minutes), so read it as an upper bound. A Mac that downloads an update may still not install it. The disk image (DMG) from clemii.com is a new install or a reinstall, so it counts under Files downloaded, never here.",
  },
];

/**
 * A KPI's last counted day and its number as the server sent it (already
 * suppressed, so possibly "<5"), or null when none was counted or the day is
 * hidden to protect a smaller one: "Latest day: hidden" would read as a fault.
 */
export function latestCountedDay(kpi: Dashboard["kpis"]["installs"]) {
  if (!kpi.window) return null;
  const day = kpi.days.find((item) => item.date === kpi.window!.to);
  return day && day.value !== null && day.value !== "hidden" ? { date: day.date, value: day.value } : null;
}

/** A source's days: its basis, and its first US Pacific day when it switched from UTC days (the update counter). */
export type SourceDays = Pick<Dashboard["counter"], "dayBasis" | "pacificSince">;

export const sourceDays = (dashboard: Dashboard, source: "website" | "counter"): SourceDays => (source === "website" ? dashboard.website : dashboard.counter);

/** The hours one day of a source runs on. */
export function basisOn(days: SourceDays, date: string): "US Pacific" | "UTC" {
  if (days.pacificSince) return date >= days.pacificSince ? "US Pacific" : "UTC";
  return days.dayBasis === "UTC" ? "UTC" : "US Pacific";
}

const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The update counter's days in a sentence: UTC days before its switch (the
 * switch day ran 32 hours, from UTC midnight to Pacific midnight), or UTC
 * days only when it names no switch.
 */
export function counterDaysText(counter: SourceDays): string {
  if (!counter.pacificSince) return "The update server's days are UTC days, which start and end at other hours than US Pacific days.";
  const switchDay = dayBefore(counter.pacificSince);
  return `The update server's days before ${formatDay(counter.pacificSince, true)} are UTC days, which start and end at other hours; its ${formatDay(switchDay, true)} ran 32 hours, from UTC midnight to Pacific midnight, so it counts more than a usual day.`;
}

/**
 * A window's days in words: "US Pacific days", "UTC days", or, across the
 * update counter's switch, "UTC days to 22 Dec, US Pacific from 23 Dec".
 */
export function daysText(days: SourceDays, window: { from: string; to: string } | null): string {
  const since = days.pacificSince;
  const mixed = window ? Boolean(since && window.from < since && window.to >= since) : days.dayBasis === "UTC, then US Pacific";
  if (mixed && since) return `UTC days to ${formatDay(dayBefore(since))}, US Pacific from ${formatDay(since)}`;
  return `${window ? basisOn(days, window.from) : days.dayBasis} days`;
}
