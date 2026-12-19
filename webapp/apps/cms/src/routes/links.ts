// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Tracked links (PRD: tracked links): make a link with campaign tags for a
// place it will be shared, list the links with their page views and tagged
// downloads, and archive one. Reading needs posts:read or analytics:read,
// changing posts:write or links:write.
// Each link has a short code (PRD: short links) for go.clemii.com/<code>; links
// made before short links get theirs once, on request.
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { and, asc, desc, gte, isNull, lte, sql } from "drizzle-orm";
import { requireScope, type AuthVariables } from "../auth/tokens";
import type { Database } from "../db/client";
import { trackedLinks, trafficSourceDaily } from "../db/schema";
import { newLinkShape, shortCodeField } from "@clemii/links";
import { archiveLink, createLink, linkQuery, sharedOn, shortenLink, type SharedOn } from "../links/service";
import { clampedStart } from "../search/analytics";
import { readTrafficState } from "../traffic/import";
import { errorSchema, validationHook } from "./errors";

const sharedOnValues = Object.keys(sharedOn) as [SharedOn, ...SharedOn[]];

const linkSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  path: z.string(),
  postId: z.uuid().nullable(),
  sharedOn: z.enum(sharedOnValues),
  source: z.string(), medium: z.string(), campaign: z.string(), content: z.string(),
  query: z.string().describe("The tags to append to the page's address, starting with ?"),
  url: z.string().nullable().describe("The whole link to share; null when the CMS does not know the website's address (CMS_SITE_URL)"),
  shortCode: z.string().nullable().describe("The short link's code; null for a link made before short links until it is given one"),
  shortUrl: z.string().nullable().describe("The short link to share, e.g. https://go.clemii.com/yt-demo; null without a code or without CMS_SHORT_LINK_URL"),
  createdAt: z.iso.datetime(),
  createdBy: z.string(),
  archivedAt: z.iso.datetime().nullable(),
  pageviews: z.number().int().describe("Page views through this link on its page, in the window"),
  downloads: z.number().int().describe("Downloads through this link, in the window"),
}).openapi("TrackedLink");

// The fields come from the shared rules (packages/links), which the Insights form checks too.
const newLinkSchema = z.object(newLinkShape).openapi("NewTrackedLink");

const shortCodeSchema = z.object({
  shortCode: shortCodeField.optional().describe("The code to give the link; left out, the CMS draws 6 random characters"),
}).openapi("NewShortCode");

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });

export function linksRoutes(db: Database, siteUrl?: string, shortLinkUrl?: string) {
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });
  // Reading: posts:read or analytics:read. Changing: posts:write or links:write,
  // which changes links and nothing else (the Insights app's token holds it).
  const read = requireScope(db, "posts:read", "analytics:read");
  const write = requireScope(db, "posts:write", "links:write");
  app.use("/v1/links", async (context, next) => (context.req.method === "GET" ? read : write)(context, next));
  app.use("/v1/links/:id", write);
  app.use("/v1/links/:id/short-code", write);
  const errors = { 401: json(errorSchema, "Missing or invalid token"), 403: json(errorSchema, "The token lacks the scope"), 400: json(errorSchema, "Invalid request") };
  const present = (link: typeof trackedLinks.$inferSelect, stats = { pageviews: 0, downloads: 0 }) => ({
    ...link, sharedOn: link.sharedOn as SharedOn, query: linkQuery(link), url: siteUrl ? `${new URL(link.path, siteUrl)}${linkQuery(link)}` : null,
    shortUrl: shortLinkUrl && link.shortCode ? `${new URL(link.shortCode, shortLinkUrl)}` : null,
    createdAt: link.createdAt.toISOString(), archivedAt: link.archivedAt?.toISOString() ?? null, ...stats,
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/links", operationId: "listLinks", tags: ["Links"], security: [{ bearer: [] }],
    description: "Tracked links, newest first, with their page views and tagged downloads over the last `days` complete days the CMS has, or since a day (and until a day).",
    request: { query: z.object({
      days: z.coerce.number().int().min(1).max(3650).default(28), since: z.iso.date().optional(),
      until: z.iso.date().optional().describe("The last day counted, when it should end before the last imported day"),
      archived: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
    }) },
    responses: { 200: json(z.object({ from: z.iso.date().nullable(), to: z.iso.date().nullable(), links: z.array(linkSchema) }).openapi("TrackedLinks"), "The links"), ...errors },
  }), async (context) => {
    const { days: span, since, until, archived } = context.req.valid("query");
    const links = await db.select().from(trackedLinks).where(archived ? undefined : isNull(trackedLinks.archivedAt)).orderBy(desc(trackedLinks.createdAt), asc(trackedLinks.name));
    const state = await readTrafficState(db);
    const last = state?.importedThrough ?? null;
    const to = last && until && until < last ? until : last;
    const from = to && state?.importedFrom && to >= state.importedFrom ? clampedStart(state.importedFrom, to, span, since) : null;
    const t = trafficSourceDaily;
    const stats = from && to ? await db.select({
      path: t.path, source: t.source, medium: t.medium, campaign: t.campaign, content: t.content,
      pageviews: sql<number>`sum(${t.pageviews})::int`, downloads: sql<number>`sum(${t.downloads})::int`,
    }).from(t).where(and(gte(t.date, from), lte(t.date, to))).groupBy(t.path, t.source, t.medium, t.campaign, t.content) : [];
    const key = (row: { path: string; source: string; medium: string; campaign: string; content: string }) => [row.path, row.source, row.medium, row.campaign, row.content].join("\n");
    const byKey = new Map(stats.map((row) => [key(row), row]));
    return context.json({ from, to: from ? to : null, links: links.map((link) => {
      const row = byKey.get(key(link));
      return present(link, { pageviews: row?.pageviews ?? 0, downloads: row?.downloads ?? 0 });
    }) }, 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/links", operationId: "createLink", tags: ["Links"], security: [{ bearer: [] }],
    description: "Makes a tracked link: where it is shared decides utm_source and utm_medium (creator, partner and ad add `who` as the source); the campaign and optional content are lowercase words joined by hyphens. A link with the same page and tags exists only once.",
    request: { body: { content: { "application/json": { schema: newLinkSchema } }, required: true } },
    responses: { 201: json(linkSchema, "The link"), 409: json(errorSchema, "A link with these tags to this page exists"), 422: json(errorSchema, "Not a valid link"), ...errors },
  }), async (context) => {
    const link = await createLink(db, context.req.valid("json"), context.get("actor"));
    return context.json(present(link), 201);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/links/{id}/short-code", operationId: "shortenLink", tags: ["Links"], security: [{ bearer: [] }],
    description: "Gives a link made before short links its short code, once: codes never change, so a short link that is out there keeps its destination.",
    request: { params: z.object({ id: z.uuid() }), body: { content: { "application/json": { schema: shortCodeSchema } }, required: false } },
    responses: { 200: json(linkSchema, "The link with its short code"), 404: json(errorSchema, "No such link"), 409: json(errorSchema, "The link has a code already, or the code is taken"), 422: json(errorSchema, "Not a valid code"), ...errors },
  }), async (context) => {
    const body = context.req.header("content-type")?.includes("application/json") ? context.req.valid("json") : {};
    const link = await shortenLink(db, context.req.valid("param").id, body.shortCode, context.get("actor"));
    return context.json(present(link), 200);
  });

  app.openapi(createRoute({
    method: "delete", path: "/v1/links/{id}", operationId: "archiveLink", tags: ["Links"], security: [{ bearer: [] }],
    description: "Archives a link: its numbers stay, but it is no longer listed.",
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 200: json(linkSchema, "The archived link"), 404: json(errorSchema, "No such link"), ...errors },
  }), async (context) => {
    const link = await archiveLink(db, context.req.valid("param").id, context.get("actor"));
    return context.json(present(link), 200);
  });

  return app;
}
