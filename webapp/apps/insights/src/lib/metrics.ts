// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The five headline KPIs in funnel order: what each counts, from which
// source and over which days, and its limits, in the words the tiles, the
// metric pages and the journey document use.
import type { Dashboard } from "./api";

export type MetricId = keyof Dashboard["kpis"];

export const metrics: Array<{ id: MetricId; title: string; unit?: string; source: "website" | "counter"; counts: string; limits: string }> = [
  {
    id: "pageviews", title: "Page views", source: "website",
    counts: "Every page view on clemii.com, as Umami counts it and the CMS imports it.",
    limits: "Not visitors: unique visitors are not imported, because summed over days they would count a person once per day. Visitors who ask not to be tracked (Do Not Track, Global Privacy Control) are not counted.",
  },
  {
    id: "downloadClicks", title: "Download clicks", source: "website",
    counts: "Clicks on Download on clemii.com.",
    limits: "Clicks, not people: repeated clicks count again (up to 5 a minute), and a link checker counts unless Umami knows it as a bot.",
  },
  {
    id: "uniqueDownloads", title: "Unique downloads", source: "website",
    counts: "Downloads at clemii.com/download, the same visitor on the same day once.",
    limits: "Not counted yet: it needs the daily-salted count at /download (PRD R3).",
  },
  {
    id: "filesDelivered", title: "Files delivered", source: "counter",
    counts: "Disk images (DMG) delivered from updates.clemii.com.",
    limits: "Files, not people: a retried or repeated download counts again, and direct links to the file count too.",
  },
  {
    id: "installs", title: "Installs checking in", unit: "per day", source: "counter",
    counts: "Macs that asked for updates, counted once per Mac per day, as an average per day.",
    limits: "Only Macs where clemii ran and reached the update server; installs with automatic update checks off are not seen; several Macs behind one network address on one day can count as one; a reinstall looks like a new install. Days are never linked, so a week is an average of days, not people.",
  },
];

export const dayBasisOf = (source: "website" | "counter") => (source === "website" ? "US Pacific days" : "UTC days");
