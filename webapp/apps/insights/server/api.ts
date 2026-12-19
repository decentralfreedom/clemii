// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The API the dashboard's page reads (openapi/insights.json), only for the
// signed-in owner (app.ts). Reads go to the CMS with its analytics:read
// token; link and annotation changes with their own narrow tokens. Each
// change is logged here with the owner's login, and in the CMS's audit log
// under the token's name.
import { OpenAPIHono, createRoute, z, type Hook } from "@hono/zod-openapi";
import { checkLink, newLinkShape, shortCodeField } from "@clemii/links";
import { CmsError, type CmsLink } from "./cms";
import { buildDashboard, type Sources } from "./dashboard";
import { daysOf, type Window } from "./days";
import { shown } from "./kpis";
import { customRange, presetRange, type Preset } from "./ranges";
import { annotationOut, dashboardSchema, errorSchema, linkSchema, linksSchema, type Link } from "./schema";
import type { Owner } from "./session";

export type ApiVariables = { owner: Owner };

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });

export const validationHook: Hook<any, any, any, any> = (result, context) => {
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
    return context.json({ error: { code: "invalid_request", message: "The request does not match the API.", problems } }, 400);
  }
};

const rangeQuery = z.object({
  range: z.enum(["7d", "30d", "90d", "custom"]).default("30d")
    .describe("The last 7, 30 or 90 complete US Pacific days, or custom with from and to"),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
});

type RangeInput = z.infer<typeof rangeQuery>;
function rangeOf(input: RangeInput, now: Date): { range: Window; problem?: undefined } | { problem: string; range?: undefined } {
  if (input.range !== "custom") return { range: presetRange(input.range as Preset, now) };
  if (!input.from || !input.to) return { problem: "A custom range needs from and to." };
  return customRange(input.from, input.to, now);
}

/** Email links reach one reader each, so their small counts are hidden; others are campaign totals, shown exactly. */
function presentLink(link: CmsLink): Link {
  const exact = (value: number) => (link.sharedOn === "email" ? shown(value) : value);
  return {
    id: link.id, name: link.name, path: link.path, sharedOn: link.sharedOn as Link["sharedOn"],
    source: link.source, medium: link.medium, campaign: link.campaign, content: link.content,
    url: link.url, shortCode: link.shortCode, shortUrl: link.shortUrl,
    createdAt: link.createdAt, createdBy: link.createdBy, archivedAt: link.archivedAt,
    clicks: exact(link.pageviews), downloads: exact(link.downloads),
  };
}

const refusal = (error: unknown) => {
  if (error instanceof CmsError) {
    return { status: (error.status === 502 ? 502 : error.status) as 400 | 404 | 409 | 422 | 502, body: { error: { code: error.code, message: error.message, ...(error.problems.length ? { problems: error.problems } : {}) } } };
  }
  throw error;
};

export function apiRoutes(sources: Sources, now: () => Date = () => new Date()) {
  const app = new OpenAPIHono<{ Variables: ApiVariables }>({ defaultHook: validationHook });
  const log = (owner: Owner, action: string, subject: string) =>
    console.info(JSON.stringify({ level: "info", message: action, githubLogin: owner.githubLogin, subject }));
  const errors = { 400: json(errorSchema, "Invalid request"), 401: json(errorSchema, "Not signed in") };
  const cmsErrors = { 404: json(errorSchema, "No such item"), 409: json(errorSchema, "Refused by the CMS"), 422: json(errorSchema, "Not valid"), 502: json(errorSchema, "The CMS failed") };

  app.openapi(createRoute({
    method: "get", path: "/api/v1/me", operationId: "getMe", tags: ["Session"],
    responses: { 200: json(z.object({ login: z.string() }).openapi("Me"), "The signed-in owner"), ...errors },
  }), (context) => context.json({ login: context.get("owner").githubLogin }, 200));

  app.openapi(createRoute({
    method: "get", path: "/api/v1/dashboard", operationId: "getDashboard", tags: ["Dashboard"],
    description: "Every block of the dashboard for a range of complete US Pacific days and the period before it, from daily totals only. The update counter's days before its switch (counter.pacificSince) are UTC days.",
    request: { query: rangeQuery },
    responses: { 200: json(dashboardSchema, "The dashboard"), ...errors },
  }), async (context) => {
    const chosen = rangeOf(context.req.valid("query"), now());
    if (chosen.problem !== undefined) return context.json({ error: { code: "invalid_range", message: chosen.problem } }, 400);
    context.header("cache-control", "no-store");
    return context.json(await buildDashboard(sources, chosen.range, now()), 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/api/v1/links", operationId: "listLinks", tags: ["Links"],
    description: "Every tracked link with its short link and its clicks and downloads over the range, newest first; archived ones too when asked.",
    request: { query: rangeQuery.extend({ archived: z.enum(["true", "false"]).default("false") }) },
    responses: { 200: json(linksSchema, "The links"), ...errors, 502: cmsErrors[502] },
  }), async (context) => {
    const query = context.req.valid("query");
    const chosen = rangeOf(query, now());
    if (chosen.problem !== undefined) return context.json({ error: { code: "invalid_range", message: chosen.problem } }, 400);
    try {
      const result = await sources.cms.links(chosen.range.from, daysOf(chosen.range).length, query.archived === "true", chosen.range.to);
      context.header("cache-control", "no-store");
      return context.json({ window: result.from && result.to ? { from: result.from, to: result.to } : null, links: result.links.map(presentLink) }, 200);
    } catch (error) {
      const { body } = refusal(error);
      return context.json(body, 502);
    }
  });

  app.openapi(createRoute({
    method: "post", path: "/api/v1/links", operationId: "createLink", tags: ["Links"],
    description: "Makes a tracked link with its short link, checked with the CMS's own rules (@clemii/links) before it is sent.",
    request: { body: { content: { "application/json": { schema: z.object(newLinkShape).openapi("NewLink") } }, required: true } },
    responses: { 201: json(linkSchema, "The link"), ...errors, ...cmsErrors },
  }), async (context) => {
    const input = context.req.valid("json");
    const checked = checkLink(input);
    if (checked.problem) return context.json({ error: { code: "invalid_link", message: checked.problem.message, problems: [`${checked.problem.field}: ${checked.problem.message}`] } }, 422);
    try {
      const link = await sources.cms.createLink(input);
      log(context.get("owner"), "Made a tracked link", `${link.name} (${link.shortUrl ?? link.path})`);
      return context.json(presentLink(link), 201);
    } catch (error) {
      const { status, body } = refusal(error);
      return context.json(body, status as 404);
    }
  });

  app.openapi(createRoute({
    method: "post", path: "/api/v1/links/{id}/short-code", operationId: "shortenLink", tags: ["Links"],
    description: "Gives a link made before short links its short code, once.",
    request: { params: z.object({ id: z.uuid() }), body: { content: { "application/json": { schema: z.object({ shortCode: shortCodeField.optional() }).openapi("NewShortCode") } }, required: true } },
    responses: { 200: json(linkSchema, "The link"), ...errors, ...cmsErrors },
  }), async (context) => {
    try {
      const link = await sources.cms.shortenLink(context.req.valid("param").id, context.req.valid("json").shortCode);
      log(context.get("owner"), "Gave a link its short code", `${link.name} (${link.shortUrl ?? link.shortCode})`);
      return context.json(presentLink(link), 200);
    } catch (error) {
      const { status, body } = refusal(error);
      return context.json(body, status as 404);
    }
  });

  app.openapi(createRoute({
    method: "delete", path: "/api/v1/links/{id}", operationId: "archiveLink", tags: ["Links"],
    description: "Archives a link: it keeps working and keeps its numbers, but is no longer listed.",
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 200: json(linkSchema, "The archived link"), ...errors, ...cmsErrors },
  }), async (context) => {
    try {
      const link = await sources.cms.archiveLink(context.req.valid("param").id);
      log(context.get("owner"), "Archived a tracked link", link.name);
      return context.json(presentLink(link), 200);
    } catch (error) {
      const { status, body } = refusal(error);
      return context.json(body, status as 404);
    }
  });

  const title = z.string().trim().min(1, "must not be empty").max(80, "must be at most 80 characters").refine((value) => !/[\r\n]/.test(value), "must be one line");

  app.openapi(createRoute({
    method: "post", path: "/api/v1/annotations", operationId: "createAnnotation", tags: ["Annotations"],
    description: "Marks a day on every chart's time axis, such as a launch.",
    request: { body: { content: { "application/json": { schema: z.object({ date: z.iso.date(), title }).openapi("NewAnnotation") } }, required: true } },
    responses: { 201: json(annotationOut, "The annotation"), ...errors, ...cmsErrors },
  }), async (context) => {
    const input = context.req.valid("json");
    try {
      const { id, date, title: saved, createdBy } = await sources.cms.createAnnotation(input);
      log(context.get("owner"), "Added an annotation", `${date}: ${saved}`);
      return context.json({ id, date, title: saved, createdBy }, 201);
    } catch (error) {
      const { status, body } = refusal(error);
      return context.json(body, status as 404);
    }
  });

  app.openapi(createRoute({
    method: "patch", path: "/api/v1/annotations/{id}", operationId: "editAnnotation", tags: ["Annotations"],
    request: { params: z.object({ id: z.uuid() }), body: { content: { "application/json": { schema: z.object({ date: z.iso.date().optional(), title: title.optional() }).openapi("AnnotationChange") } }, required: true } },
    responses: { 200: json(annotationOut, "The annotation"), ...errors, ...cmsErrors },
  }), async (context) => {
    try {
      const { id, date, title: saved, createdBy } = await sources.cms.editAnnotation(context.req.valid("param").id, context.req.valid("json"));
      log(context.get("owner"), "Changed an annotation", `${date}: ${saved}`);
      return context.json({ id, date, title: saved, createdBy }, 200);
    } catch (error) {
      const { status, body } = refusal(error);
      return context.json(body, status as 404);
    }
  });

  app.openapi(createRoute({
    method: "delete", path: "/api/v1/annotations/{id}", operationId: "deleteAnnotation", tags: ["Annotations"],
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 204: { description: "Deleted" }, ...errors, ...cmsErrors },
  }), async (context) => {
    try {
      await sources.cms.deleteAnnotation(context.req.valid("param").id);
      log(context.get("owner"), "Deleted an annotation", context.req.valid("param").id);
      return context.body(null, 204);
    } catch (error) {
      const { status, body } = refusal(error);
      return context.json(body, status as 404);
    }
  });

  return app;
}
