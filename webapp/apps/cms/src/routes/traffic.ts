// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Page views and downloads from Umami (PRD R11), per post and for the whole
// site, over the last `days` complete days the CMS has, or since a day: the
// visit and download steps of the funnel after Google's impressions and
// clicks. Page views count every visit, not only those from Google, and only
// visitors who did not ask not to be tracked (DNT, GPC).
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { and, asc, desc, eq, gte, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { requireScope, type AuthVariables } from "../auth/tokens";
import type { Database } from "../db/client";
import { trafficDaily, trafficPageDaily, trafficSiteDaily, trafficSourceDaily } from "../db/schema";
import { channels, pageTypes } from "../traffic/channels";
import { getPost } from "../posts/service";
import { clampedStart } from "../search/analytics";
import { readTrafficState } from "../traffic/import";
import { errorSchema, validationHook } from "./errors";

const trafficDaySchema = z.object({
  date: z.iso.date().describe("A US Pacific day, as Search Console's"),
  pageviews: z.number().int(),
  downloads: z.number().int().describe("Downloads started from these pages"),
}).openapi("TrafficDay");

const trafficSchema = z.object({
  from: z.iso.date().nullable().describe("The first day in the window; null until the first import"),
  to: z.iso.date().nullable().describe("The last complete day imported"),
  importedAt: z.iso.datetime().nullable(),
  totals: z.object({ pageviews: z.number().int(), downloads: z.number().int() }),
  days: z.array(trafficDaySchema).describe("Only days with numbers; a day in the window without one had none"),
}).openapi("Traffic");

const rangeQuery = z.object({
  days: z.coerce.number().int().min(1).max(3650).default(28),
  since: z.iso.date().optional(),
});

const groupings = {
  channel: ["channel"],
  source: ["channel", "source"],
  campaign: ["source", "medium", "campaign", "content"],
  page: ["path", "postId", "pageType"],
  pageType: ["pageType"],
} as const;
type Grouping = keyof typeof groupings;

const sourceRowSchema = z.object({
  channel: z.enum(channels).optional(),
  source: z.string().optional().describe("The link's utm_source, else the referring domain; \"\" for none"),
  medium: z.string().optional(),
  campaign: z.string().optional(),
  content: z.string().optional(),
  path: z.string().optional(),
  postId: z.uuid().nullable().optional(),
  pageType: z.enum(pageTypes).optional(),
  pageviews: z.number().int(),
  downloads: z.number().int().describe("Downloads through tagged links only: an untagged download's source is unknown"),
}).openapi("TrafficSourceRow");

const trafficSourcesSchema = z.object({
  from: z.iso.date().nullable(),
  to: z.iso.date().nullable(),
  importedAt: z.iso.datetime().nullable(),
  groupBy: z.enum(Object.keys(groupings) as [Grouping, ...Grouping[]]),
  totals: z.object({ pageviews: z.number().int(), downloads: z.number().int() }).describe("Over the filtered rows, before the limit"),
  rows: z.array(sourceRowSchema).describe("Most page views first"),
}).openapi("TrafficSources");

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });

async function trafficWindow(db: Database, span: number, since?: string) {
  const state = await readTrafficState(db);
  const to = state?.importedThrough ?? null;
  const coverage = state?.importedFrom ?? null;
  const importedAt = state?.importedAt?.toISOString() ?? null;
  if (!to || !coverage) return { from: null, to: null, importedAt };
  return { from: clampedStart(coverage, to, span, since), to, importedAt };
}

const totalsOf = (days: Array<{ pageviews: number; downloads: number }>) =>
  days.reduce((sum, day) => ({ pageviews: sum.pageviews + day.pageviews, downloads: sum.downloads + day.downloads }), { pageviews: 0, downloads: 0 });

export function trafficRoutes(db: Database) {
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });
  app.use("/v1/traffic", requireScope(db, "posts:read", "analytics:read"));
  app.use("/v1/traffic/sources", requireScope(db, "posts:read", "analytics:read"));
  app.use("/v1/traffic/pages", requireScope(db, "posts:read", "analytics:read"));
  app.use("/v1/traffic/flow", requireScope(db, "posts:read", "analytics:read"));
  app.use("/v1/posts/:id/traffic", requireScope(db, "posts:read"));
  const errors = {
    401: json(errorSchema, "Missing or invalid token"),
    403: json(errorSchema, "The token lacks the reading scope: posts:read, or analytics:read for the whole site's numbers"),
    400: json(errorSchema, "Invalid query"),
  };

  app.openapi(createRoute({
    method: "get", path: "/v1/posts/{id}/traffic", operationId: "getPostTraffic", tags: ["Posts"], security: [{ bearer: [] }],
    description: "A post's page views and downloads from Umami, per US Pacific day, at every address the post has had.",
    request: { params: z.object({ id: z.uuid() }), query: rangeQuery },
    responses: { 200: json(trafficSchema, "The post's traffic"), 404: json(errorSchema, "No such post"), ...errors },
  }), async (context) => {
    const { id } = context.req.valid("param");
    const { days: span, since } = context.req.valid("query");
    await getPost(db, id);
    const { from, to, importedAt } = await trafficWindow(db, span, since);
    if (!from || !to) return context.json({ from, to, importedAt, totals: totalsOf([]), days: [] }, 200);
    const days = await db.select({ date: trafficDaily.date, pageviews: trafficDaily.pageviews, downloads: trafficDaily.downloads })
      .from(trafficDaily).where(and(eq(trafficDaily.postId, id), gte(trafficDaily.date, from), lte(trafficDaily.date, to)))
      .orderBy(asc(trafficDaily.date));
    return context.json({ from, to, importedAt, totals: totalsOf(days), days }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/traffic", operationId: "getSiteTraffic", tags: ["Posts"], security: [{ bearer: [] }],
    description: "The whole site's page views and downloads from Umami, per US Pacific day: every page, the home and release pages too.",
    request: { query: rangeQuery },
    responses: { 200: json(trafficSchema, "The site's traffic"), ...errors },
  }), async (context) => {
    const { days: span, since } = context.req.valid("query");
    const { from, to, importedAt } = await trafficWindow(db, span, since);
    if (!from || !to) return context.json({ from, to, importedAt, totals: totalsOf([]), days: [] }, 200);
    const days = await db.select({ date: trafficSiteDaily.date, pageviews: trafficSiteDaily.pageviews, downloads: trafficSiteDaily.downloads })
      .from(trafficSiteDaily).where(and(gte(trafficSiteDaily.date, from), lte(trafficSiteDaily.date, to)))
      .orderBy(asc(trafficSiteDaily.date));
    return context.json({ from, to, importedAt, totals: totalsOf(days), days }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/traffic/sources", operationId: "getTrafficSources", tags: ["Posts"], security: [{ bearer: [] }],
    description: "Page views and tagged downloads by channel, source, campaign, page or page type, over complete US Pacific days: the whole site, or narrowed to a post, a page type, a channel or a source. Every page of the site counts, not only posts.",
    request: {
      query: rangeQuery.extend({
        groupBy: z.enum(Object.keys(groupings) as [Grouping, ...Grouping[]]).default("channel"),
        postId: z.uuid().optional(),
        pageType: z.enum(pageTypes).optional(),
        channel: z.enum(channels).optional(),
        source: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(50),
      }),
    },
    responses: { 200: json(trafficSourcesSchema, "The traffic by source"), ...errors },
  }), async (context) => {
    const { days: span, since, groupBy, postId, pageType, channel, source, limit } = context.req.valid("query");
    const { from, to, importedAt } = await trafficWindow(db, span, since);
    if (!from || !to) return context.json({ from, to, importedAt, groupBy, totals: totalsOf([]), rows: [] }, 200);
    const t = trafficSourceDaily;
    const where: SQL[] = [gte(t.date, from), lte(t.date, to)];
    if (postId) where.push(eq(t.postId, postId));
    if (pageType) where.push(eq(t.pageType, pageType));
    if (channel) where.push(eq(t.channel, channel));
    if (source !== undefined) where.push(eq(t.source, source.toLowerCase()));
    // Campaigns are the tagged links only.
    if (groupBy === "campaign") where.push(or(ne(t.medium, ""), ne(t.campaign, ""))!);
    const columns = { channel: t.channel, source: t.source, medium: t.medium, campaign: t.campaign, content: t.content, path: t.path, postId: t.postId, pageType: t.pageType };
    const keys = groupings[groupBy];
    const selected = Object.fromEntries(keys.map((key) => [key, columns[key]]));
    const pageviews = sql<number>`sum(${t.pageviews})::int`;
    const downloads = sql<number>`sum(${t.downloads})::int`;
    const rows = await db.select({ ...selected, pageviews, downloads }).from(t).where(and(...where))
      .groupBy(...keys.map((key) => columns[key])).orderBy(desc(pageviews), desc(downloads)).limit(limit);
    const [totals] = await db.select({ pageviews: sql<number>`coalesce(sum(${t.pageviews}), 0)::int`, downloads: sql<number>`coalesce(sum(${t.downloads}), 0)::int` })
      .from(t).where(and(...where));
    return context.json({ from, to, importedAt, groupBy, totals: totals!, rows: rows as Array<z.infer<typeof sourceRowSchema>> }, 200);
  });

  const pageRowSchema = z.object({
    path: z.string(), postId: z.uuid().nullable(), pageType: z.enum(pageTypes),
    pageviews: z.number().int(), downloads: z.number().int().describe("Every download started from this page, tagged or not"),
  }).openapi("TrafficPage");

  app.openapi(createRoute({
    method: "get", path: "/v1/traffic/pages", operationId: "getTrafficPages", tags: ["Posts"], security: [{ bearer: [] }],
    description: "Every page of the site with its page views and all its downloads, over complete US Pacific days, most viewed first; optionally one page type.",
    request: { query: rangeQuery.extend({ pageType: z.enum(pageTypes).optional(), limit: z.coerce.number().int().min(1).max(500).default(50) }) },
    responses: { 200: json(z.object({
      from: z.iso.date().nullable(), to: z.iso.date().nullable(), importedAt: z.iso.datetime().nullable(),
      totals: z.object({ pageviews: z.number().int(), downloads: z.number().int() }), rows: z.array(pageRowSchema),
    }).openapi("TrafficPages"), "The pages"), ...errors },
  }), async (context) => {
    const { days: span, since, pageType, limit } = context.req.valid("query");
    const { from, to, importedAt } = await trafficWindow(db, span, since);
    if (!from || !to) return context.json({ from, to, importedAt, totals: totalsOf([]), rows: [] }, 200);
    const t = trafficPageDaily;
    const where: SQL[] = [gte(t.date, from), lte(t.date, to)];
    if (pageType) where.push(eq(t.pageType, pageType));
    const pageviews = sql<number>`sum(${t.pageviews})::int`;
    const downloads = sql<number>`sum(${t.downloads})::int`;
    const rows = await db.select({ path: t.path, postId: t.postId, pageType: t.pageType, pageviews, downloads }).from(t).where(and(...where))
      .groupBy(t.path, t.postId, t.pageType).orderBy(desc(pageviews), desc(downloads), asc(t.path)).limit(limit);
    const [totals] = await db.select({ pageviews: sql<number>`coalesce(sum(${t.pageviews}), 0)::int`, downloads: sql<number>`coalesce(sum(${t.downloads}), 0)::int` }).from(t).where(and(...where));
    return context.json({ from, to, importedAt, totals: totals!, rows: rows as Array<z.infer<typeof pageRowSchema>> }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/traffic/flow", operationId: "getTrafficFlow", tags: ["Posts"], security: [{ bearer: [] }],
    description: "From channel to page type to download, over complete US Pacific days: page views from each channel to each page type, and each page type's page views and downloads. Both come from the same daily reads, so a page type's page views equal the sum of its channels'.",
    request: { query: rangeQuery },
    responses: { 200: json(z.object({
      from: z.iso.date().nullable(), to: z.iso.date().nullable(),
      links: z.array(z.object({ channel: z.enum(channels), pageType: z.enum(pageTypes), pageviews: z.number().int() })),
      pageTypes: z.array(z.object({ pageType: z.enum(pageTypes), pageviews: z.number().int(), downloads: z.number().int() })),
    }).openapi("TrafficFlow"), "The flow"), ...errors },
  }), async (context) => {
    const { days: span, since } = context.req.valid("query");
    const { from, to } = await trafficWindow(db, span, since);
    if (!from || !to) return context.json({ from, to, links: [], pageTypes: [] }, 200);
    const s = trafficSourceDaily, p = trafficPageDaily;
    const links = await db.select({ channel: s.channel, pageType: s.pageType, pageviews: sql<number>`sum(${s.pageviews})::int` })
      .from(s).where(and(gte(s.date, from), lte(s.date, to))).groupBy(s.channel, s.pageType).orderBy(desc(sql`sum(${s.pageviews})`));
    const types = await db.select({ pageType: p.pageType, pageviews: sql<number>`sum(${p.pageviews})::int`, downloads: sql<number>`sum(${p.downloads})::int` })
      .from(p).where(and(gte(p.date, from), lte(p.date, to))).groupBy(p.pageType).orderBy(desc(sql`sum(${p.pageviews})`));
    return context.json({ from, to, links: links as Array<{ channel: (typeof channels)[number]; pageType: (typeof pageTypes)[number]; pageviews: number }>, pageTypes: types as Array<{ pageType: (typeof pageTypes)[number]; pageviews: number; downloads: number }> }, 200);
  });

  return app;
}
