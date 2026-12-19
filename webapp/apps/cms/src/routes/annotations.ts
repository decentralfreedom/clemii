// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Annotations: events on the Insights dashboard's time axis, such as a launch
// (PRD: privacy-first usage counts, R5). Reading needs posts:read or
// analytics:read; adding, editing and deleting need annotations:write, which
// does nothing else. Every change is in the audit log with who made it.
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { asc, eq } from "drizzle-orm";
import { recordAudit } from "../audit/log";
import { requireScope, type AuthVariables } from "../auth/tokens";
import type { Database } from "../db/client";
import { annotations } from "../db/schema";
import { errorSchema, validationHook } from "./errors";

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });

const annotationSchema = z.object({
  id: z.uuid(),
  date: z.iso.date().describe("The UTC day it marks"),
  title: z.string(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).openapi("Annotation");

const title = z.string().trim().min(1, "must not be empty").max(80, "must be at most 80 characters")
  .refine((value) => !/[\r\n]/.test(value), "must be one line");
const newAnnotationSchema = z.object({ date: z.iso.date(), title }).openapi("NewAnnotation");
const annotationChangeSchema = z.object({ date: z.iso.date().optional(), title: title.optional() }).openapi("AnnotationChange");

type Row = typeof annotations.$inferSelect;
const present = (row: Row) => ({ ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
const subject = (row: { date: string; title: string }) => `${row.date}: ${row.title}`;

export function annotationRoutes(db: Database) {
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });
  const read = requireScope(db, "posts:read", "analytics:read");
  const write = requireScope(db, "annotations:write");
  app.use("/v1/annotations", async (context, next) => (context.req.method === "GET" ? read : write)(context, next));
  app.use("/v1/annotations/:id", write);
  const errors = { 400: json(errorSchema, "Invalid request"), 401: json(errorSchema, "Missing or invalid token"), 403: json(errorSchema, "The token lacks the scope") };
  const missing = { error: { code: "annotation_not_found", message: "No such annotation." } };

  app.openapi(createRoute({
    method: "get", path: "/v1/annotations", operationId: "listAnnotations", tags: ["Analytics"], security: [{ bearer: [] }],
    description: "Every annotation, oldest day first.",
    responses: { 200: json(z.object({ annotations: z.array(annotationSchema) }).openapi("Annotations"), "The annotations"), ...errors },
  }), async (context) => {
    const rows = await db.select().from(annotations).orderBy(asc(annotations.date), asc(annotations.createdAt));
    return context.json({ annotations: rows.map(present) }, 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/annotations", operationId: "createAnnotation", tags: ["Analytics"], security: [{ bearer: [] }],
    description: "Marks a UTC day with a short title, such as \"Product Hunt launch\".",
    request: { body: { content: { "application/json": { schema: newAnnotationSchema } }, required: true } },
    responses: { 201: json(annotationSchema, "The annotation"), ...errors },
  }), async (context) => {
    const input = context.req.valid("json");
    const actor = context.get("actor");
    const row = await db.transaction(async (tx) => {
      const [created] = await tx.insert(annotations).values({ ...input, createdBy: actor.name }).returning();
      await recordAudit(tx, actor, "annotation.created", { subject: subject(created!) });
      return created!;
    });
    return context.json(present(row), 201);
  });

  app.openapi(createRoute({
    method: "patch", path: "/v1/annotations/{id}", operationId: "editAnnotation", tags: ["Analytics"], security: [{ bearer: [] }],
    description: "Changes an annotation's day or title.",
    request: { params: z.object({ id: z.uuid() }), body: { content: { "application/json": { schema: annotationChangeSchema } }, required: true } },
    responses: { 200: json(annotationSchema, "The annotation"), 404: json(errorSchema, "No such annotation"), ...errors },
  }), async (context) => {
    const { id } = context.req.valid("param");
    const change = context.req.valid("json");
    const actor = context.get("actor");
    const row = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(annotations).where(eq(annotations.id, id)).for("update");
      if (!before) return undefined;
      const [after] = await tx.update(annotations).set({ ...change, updatedAt: new Date() }).where(eq(annotations.id, id)).returning();
      await recordAudit(tx, actor, "annotation.edited", { subject: `${subject(before)} → ${subject(after!)}` });
      return after!;
    });
    return row ? context.json(present(row), 200) : context.json(missing, 404);
  });

  app.openapi(createRoute({
    method: "delete", path: "/v1/annotations/{id}", operationId: "deleteAnnotation", tags: ["Analytics"], security: [{ bearer: [] }],
    description: "Deletes an annotation; the audit log keeps its day and title.",
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 204: { description: "Deleted" }, 404: json(errorSchema, "No such annotation"), ...errors },
  }), async (context) => {
    const { id } = context.req.valid("param");
    const actor = context.get("actor");
    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx.delete(annotations).where(eq(annotations.id, id)).returning();
      if (row) await recordAudit(tx, actor, "annotation.deleted", { subject: subject(row) });
      return row;
    });
    return deleted ? context.body(null, 204) : context.json(missing, 404);
  });

  return app;
}
