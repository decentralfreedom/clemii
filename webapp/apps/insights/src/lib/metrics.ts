// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The five headline KPIs in funnel order: what each counts, from which
// source and over which days, and its limits (short, then in full), in the
// words the tiles, the metric pages and the journey document use.
import type { Dashboard } from "./api";

export type MetricId = keyof Dashboard["kpis"];

export const metrics: Array<{ id: MetricId; title: string; unit?: string; source: "website" | "counter"; counts: string; limits: string; more: string }> = [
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
    id: "installs", title: "Active installs", unit: "per day", source: "counter",
    counts: "Macs that checked for updates, once per Mac per day, as an average per counted day.",
    limits: "Macs running clemii, new and old alike; no source.",
    more: "Only Macs where clemii ran and reached the update server; installs with automatic update checks off are not seen; several Macs behind one network address on one day can count as one; a reinstall looks like a new install. Days are never linked, so a period is an average of days, not people. An update check carries no source, so installs cannot be split by channel.",
  },
];

export const dayBasisOf = (source: "website" | "counter") => (source === "website" ? "US Pacific days" : "UTC days");
