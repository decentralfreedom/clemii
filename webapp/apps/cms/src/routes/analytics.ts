// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The site's numbers per day for any range of days, for the Insights
// dashboard (PRD: privacy-first usage counts, R5). The other traffic routes
// read a window that ends on the last imported day, summed; a dashboard needs
// a range it chooses (a period and the one before it) and every day of it, so
// it can compare periods and draw them. Daily totals only, as imported from
// Umami (US Pacific days); nothing here describes a visitor.
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { and, asc, gt, gte, lte, sql } from "drizzle-orm";
import { requireScope, type AuthVariables } from "../auth/tokens";
import type { Database } from "../db/client";
import { trafficPageDaily, trafficSiteDaily, trafficSourceDaily } from "../db/schema";
import { channels, pageTypes } from "../traffic/channels";
import { readTrafficState } from "../traffic/import";
import { errorSchema, validationHook } from "./errors";

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });

/** The longest range one request reads: a year and a period before it. */
export const maxAnalyticsDays = 800;

const dailySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  coverage: z.object({
    from: z.iso.date().nullable().describe("The first day the CMS has numbers for; null until the first import"),
    to: z.iso.date().nullable().describe("The last complete day imported"),
    importedAt: z.iso.datetime().nullable(),
  }).describe("Days of the range outside coverage have no numbers: unknown, not zero"),
  days: z.array(z.object({ date: z.iso.date(), pageviews: z.number().int(), downloads: z.number().int() }))
    .describe("The whole site per US Pacific day; only days with a row"),
  pageTypes: z.array(z.object({ date: z.iso.date(), pageType: z.enum(pageTypes), pageviews: z.number().int(), downloads: z.number().int() }))
    .describe("Page views and every download started on each type of page, per day"),
  attributedDownloads: z.array(z.object({
    date: z.iso.date(), pageType: z.enum(pageTypes), channel: z.enum(channels),
    source: z.string(), medium: z.string(), campaign: z.string(), content: z.string(),
    downloads: z.number().int(),
  })).describe("Downloads whose source is known, per day, page type and source: a link's campaign tags, or else the source its download link carried (via: direct, a search engine or a referring site); other downloads' source is unknown"),
}).openapi("AnalyticsDaily");

const day = z.iso.date();

export function analyticsRoutes(db: Database) {
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });
  app.use("/v1/analytics/daily", requireScope(db, "posts:read", "analytics:read"));

  app.openapi(createRoute({
    method: "get", path: "/v1/analytics/daily", operationId: "getAnalyticsDaily", tags: ["Analytics"], security: [{ bearer: [] }],
    description: `The whole site's page views and downloads per US Pacific day from \`from\` to \`to\` (at most ${maxAnalyticsDays} days), with downloads per page type and the downloads whose source is known per day. Daily totals only.`,
    request: {
      query: z.object({ from: day, to: day }).refine((query) => query.from <= query.to, { message: "from must not be after to", path: ["from"] })
        .refine((query) => (Date.parse(query.to) - Date.parse(query.from)) / 86_400_000 < maxAnalyticsDays, { message: `at most ${maxAnalyticsDays} days`, path: ["to"] }),
    },
    responses: {
      200: json(dailySchema, "The days"),
      400: json(errorSchema, "Invalid range"),
      401: json(errorSchema, "Missing or invalid token"),
      403: json(errorSchema, "The token lacks posts:read or analytics:read"),
    },
  }), async (context) => {
    const { from, to } = context.req.valid("query");
    const state = await readTrafficState(db);
    const coverage = { from: state?.importedFrom ?? null, to: state?.importedThrough ?? null, importedAt: state?.importedAt?.toISOString() ?? null };
    const site = trafficSiteDaily, page = trafficPageDaily, source = trafficSourceDaily;
    const [days, types, tagged] = await Promise.all([
      db.select({ date: site.date, pageviews: site.pageviews, downloads: site.downloads }).from(site)
        .where(and(gte(site.date, from), lte(site.date, to))).orderBy(asc(site.date)),
      db.select({ date: page.date, pageType: page.pageType, pageviews: sql<number>`sum(${page.pageviews})::int`, downloads: sql<number>`sum(${page.downloads})::int` })
        .from(page).where(and(gte(page.date, from), lte(page.date, to)))
        .groupBy(page.date, page.pageType).orderBy(asc(page.date), asc(page.pageType)),
      db.select({
        date: source.date, pageType: source.pageType, channel: source.channel, source: source.source, medium: source.medium,
        campaign: source.campaign, content: source.content, downloads: sql<number>`sum(${source.downloads})::int`,
      }).from(source).where(and(gte(source.date, from), lte(source.date, to), gt(source.downloads, 0)))
        .groupBy(source.date, source.pageType, source.channel, source.source, source.medium, source.campaign, source.content)
        .orderBy(asc(source.date)),
    ]);
    return context.json({
      from, to, coverage, days,
      pageTypes: types as Array<{ date: string; pageType: (typeof pageTypes)[number]; pageviews: number; downloads: number }>,
      attributedDownloads: tagged as Array<{ date: string; pageType: (typeof pageTypes)[number]; channel: (typeof channels)[number]; source: string; medium: string; campaign: string; content: string; downloads: number }>,
    }, 200);
  });

  return app;
}
