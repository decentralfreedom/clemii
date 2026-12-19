// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The headline KPIs: the five in funnel order, then update downloads beside
// the installed base. What each counts, from which source and over which
// days, and its limits (short, then in full), in the words the tiles, the
// metric pages and the journey document use.
import type { Dashboard } from "./api";

export type MetricId = keyof Dashboard["kpis"];

export const metrics: Array<{
  id: MetricId; title: string; unit?: string; source: "website" | "counter"; counts: string; limits: string; more: string;
  /** A daily number averaged over the period: the tile and page also show its latest counted day. */
  latestDay?: boolean;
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
    id: "uniqueDownloads", title: "Unique downloads", source: "website",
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
    counts: "Macs that checked for updates, once per Mac per UTC day: each day's total, and the period's average per counted day.",
    limits: "Macs running clemii, new and old alike; before alpha 17 only after a manual check.",
    more: "Before alpha 17 (19 December 2026) clemii looked for updates only when someone chose Check for Updates…, so most Macs on older versions are not seen until they update; from alpha 17 clemii checks once a day by itself (release notes of 0.1.0-alpha.17). Only Macs where clemii ran and reached the update server; installs with automatic update checks off are not seen; several Macs behind one network address on one day can count as one; a reinstall looks like a new install. Days are never linked, so a period is an average of days, not people. An update check carries no source, so installs cannot be split by channel.",
  },
  {
    id: "updates", title: "Updates", unit: "downloads started", source: "counter",
    counts: "Update downloads started (full ZIP or delta) from updates.clemii.com, summed per UTC day.",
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

export const dayBasisOf =(source: "website" | "counter") => (source === "website" ? "US Pacific days" : "UTC days");
