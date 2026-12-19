// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The Insights API's shapes (openapi/insights.json). The browser gets only
// these: daily totals, every count from 1 to 4 already replaced by "<5".
import { z } from "@hono/zod-openapi";
import { sharedOnValues } from "@clemii/links";
import { sourceBuckets } from "./kpis";

const day = z.iso.date();
const window = z.object({ from: day, to: day }).openapi("Window");
export const shownSchema = z.union([z.number().int().min(0), z.literal("<5"), z.literal("hidden")]).nullable()
  .describe("A count: the number, \"<5\" for 1 to 4 (k-anonymity), \"hidden\" for a larger count hidden so that a \"<5\" cannot be worked out from a total, or null when unknown").openapi("Shown");
const change = z.object({ delta: z.number(), percent: z.number().nullable().describe("Only from a base of 20") }).nullable().openapi("Change");

export const kpiSchema = z.object({
  value: shownSchema, previous: shownSchema, change,
  window: window.nullable().describe("The days the value covers: the period's counted days"),
  previousWindow: window.nullable().describe("The days the previous value covers; null when the periods are not compared"),
  period: window.nullable().describe("The whole period, which days covers; wider than window when counting started or stopped inside it"),
  missing: z.string().nullable().describe("Why there is no number"),
  noComparison: z.string().nullable().describe("Why there is a number but no comparison: the periods were counted on different numbers of days"),
  days: z.array(z.object({ date: day, value: shownSchema })),
  previousDays: z.array(z.object({ date: day, value: shownSchema })),
}).openapi("Kpi");

const dayBasis = z.enum(["US Pacific", "UTC"]).describe("The hours a day runs on: a US Pacific day, or a UTC day (the update counter before it switched to US Pacific days)");
const windowBasis = z.enum(["US Pacific", "UTC", "UTC, then US Pacific"]).describe("The hours the days run on: all US Pacific, all UTC, or UTC days then US Pacific days");

const sourceStatus = z.object({
  status: z.enum(["ok", "no_data", "not_configured", "error"]),
  message: z.string().nullable(),
  dayBasis: windowBasis.describe("The hours the period's days run on"),
  pacificSince: day.nullable().describe("The source's first US Pacific day, when its days changed from UTC (the update counter); earlier days are UTC days. Null when every day is of dayBasis"),
  window: window.nullable().describe("The period's counted days, which the blocks sum"),
  previousWindow: window.nullable().describe("The previous period's counted days, when it compares like for like"),
  period: window.nullable().describe("The whole period the charts show"),
  noComparison: z.string().nullable().describe("Why the periods are not compared"),
  lagDays: z.number().int().describe("How many days the window ends before the range, because the source has not counted them yet"),
  coverage: z.object({ from: day.nullable(), to: day.nullable() }),
}).openapi("SourceStatus");

const annotationSchema = z.object({ id: z.string(), date: day, title: z.string(), createdBy: z.string() }).openapi("Annotation");

const impact = z.object({
  days: z.number().int().describe("Days on each side: the day itself and after it, against as many before it"),
  before: z.object({ window, value: shownSchema }), after: z.object({ window, value: shownSchema }), change,
}).nullable().describe("Null unless both sides were counted in full").openapi("Impact");
const leading = z.object({ id: z.enum(sourceBuckets), label: z.string(), value: shownSchema, share: z.number().nullable(), change }).nullable();

const milestone = z.object({ days: z.number().int().nullable(), status: z.enum(["reached", "not_yet", "before_counting", "no_data"]) });

export const dashboardSchema = z.object({
  range: z.object({ from: day, to: day, days: z.number().int(), previous: window }),
  generatedAt: z.iso.datetime(),
  website: sourceStatus,
  counter: sourceStatus,
  kpis: z.object({ pageviews: kpiSchema, downloadClicks: kpiSchema, uniqueDownloads: kpiSchema, filesDelivered: kpiSchema, installs: kpiSchema, updates: kpiSchema.describe("Update downloads started (ZIP and delta) per day, summed; not installs") }),
  funnel: z.array(z.object({
    id: z.enum(["pageviews", "downloadClicks", "filesDelivered", "installs"]), label: z.string(), value: shownSchema,
    source: z.enum(["website", "counter"]), window: window.nullable().describe("The step's own complete days"),
    dayBasis: windowBasis.describe("The hours the step's days run on"),
    basis: z.string().describe("What the step counts"),
    fromPrevious: z.object({
      perHundred: z.number().nullable().describe("Only over days of one day basis (US Pacific), from a base of 20"), note: z.string(),
      window: window.nullable().describe("The days the rate covers: those both steps counted"),
      missing: z.string().nullable().describe("Why there is no rate"),
    }).nullable(),
  })).openapi("Funnel"),
  sources: z.object({
    buckets: z.array(z.object({
      id: z.enum(sourceBuckets), label: z.string(), value: shownSchema, previous: shownSchema, change,
      counted: z.boolean().describe("false while the data to tell this source apart is missing"),
      share: z.number().nullable().describe("Its share of the download clicks: only from 20 clicks and a shown count"),
    })),
    comparable: z.boolean().describe("Whether per-source changes compare like with like: both periods on or after recordedSince"),
    recorded: z.boolean().describe("Whether this period's sources were recorded on every day of it: it starts on or after recordedSince"),
    recordedSince: day.describe("The day downloads began to carry their page's source"),
    top: leading.describe("The source with the most downloads, only when recorded (never Source unknown, never a hidden count)"),
    unknown: leading.describe("Source unknown, when it has downloads"),
    rise: leading.describe("The source that rose the most, only when comparable"),
    days: z.array(z.object({ date: day, values: z.record(z.string(), shownSchema), hidden: z.number().int().describe("What the day's hidden sources add up to (two or more of them, together 5 or more), so the bars reach the day's clicks") })),
    campaigns: z.array(z.object({ source: z.string(), medium: z.string(), campaign: z.string(), content: z.string(), link: z.string().nullable(), downloads: shownSchema, previous: shownSchema, change }))
      .describe("Tagged links (with medium or campaign) and referring sites (source only), most downloads first"),
  }).openapi("Sources"),
  deliveries: z.array(z.object({ date: day, dayBasis, clicks: shownSchema.describe("Download clicks, only on the update counter's US Pacific days; null on its UTC days"), dmg: shownSchema, installs: shownSchema }))
    .describe("Files downloaded and active installs per update counter day, and download clicks on its US Pacific days only"),
  installs: z.object({
    versions: z.array(z.string()).describe("The versions with the most installs, newest first, then other"),
    days: z.array(z.object({ date: day, total: shownSchema, byVersion: z.record(z.string(), shownSchema), hidden: z.number().int().describe("What the day's hidden versions add up to (two or more of them, together 5 or more)") })),
  }),
  updates: z.object({
    versions: z.array(z.string()).describe("The release versions drawn, newest first, then other: what the update downloads update to"),
    days: z.array(z.object({ date: day, total: shownSchema, byVersion: z.record(z.string(), shownSchema), hidden: z.number().int().describe("What the day's hidden versions add up to (two or more of them, together 5 or more)") })),
  }).describe("Update downloads started (ZIP and delta) per day, by the release they update to"),
  versions: z.object({
    shares: z.array(z.object({ date: day, shares: z.record(z.string(), z.number()), hidden: z.number().describe("The share of the day's hidden versions together") })).describe("Per day with at least 5 installs: the share of each version whose count is shown, and of the hidden ones together"),
    releases: z.array(z.object({
      version: z.string(), date: day,
      shares: z.object({ d1: z.number().nullable(), d3: z.number().nullable(), d7: z.number().nullable(), d14: z.number().nullable() }),
      to50: milestone, to90: milestone,
    })),
  }),
  posts: z.object({
    window: window.nullable(),
    rows: z.array(z.object({ postId: z.string(), title: z.string(), pageviews: shownSchema, downloads: shownSchema, perHundred: z.number().nullable().describe("Downloads per 100 page views, from 20 page views") })),
    message: z.string().nullable(),
  }),
  annotations: z.array(annotationSchema),
  impacts: z.array(z.object({ annotationId: z.string(), downloadClicks: impact, pageviews: impact }))
    .describe("For each annotation in the website's period: the days from it on against as many days before it, on US Pacific days (the annotation's date read as a US Pacific day)"),
}).openapi("Dashboard");
export type Dashboard = z.infer<typeof dashboardSchema>;

export const linkSchema = z.object({
  id: z.string(), name: z.string(), path: z.string(), sharedOn: z.enum(sharedOnValues),
  source: z.string(), medium: z.string(), campaign: z.string(), content: z.string(),
  url: z.string().nullable(), shortCode: z.string().nullable(), shortUrl: z.string().nullable(),
  createdAt: z.iso.datetime(), createdBy: z.string(), archivedAt: z.iso.datetime().nullable(),
  clicks: shownSchema.describe("Page views through the link on its page; exact, except email links (one reader each), where 1 to 4 is <5"),
  downloads: shownSchema,
}).openapi("Link");
export type Link = z.infer<typeof linkSchema>;

export const linksSchema = z.object({ window: window.nullable(), links: z.array(linkSchema) }).openapi("Links");

export const annotationOut = annotationSchema;
export const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), problems: z.array(z.string()).optional() }),
}).openapi("Error");
