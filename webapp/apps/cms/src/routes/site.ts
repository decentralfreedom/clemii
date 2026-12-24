// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What the website build reads: the site revision (public, so the build can
// fetch it with Dockerfile ADD, which re-runs the export step only when it
// changes), the export of published posts and the image originals it lists.
// The last two need posts:read; the build holds a read-only token.
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { requireScope, type AuthVariables } from "../auth/tokens";
import { media, siteState } from "../db/schema";
import { mediaThumbnail, originalKey, type Cms } from "../media/service";
import { exportSite } from "../site/export";
import { errorSchema, validationHook } from "./errors";

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });
const security = [{ bearer: [] }];
const auth = {
  401: json(errorSchema, "Missing or invalid token"),
  403: json(errorSchema, "The token lacks the required scope"),
};

const exportSchema = z.object({
  revision: z.number().int().describe("The site revision these posts reflect; the built site serves it at /blog/revision.txt."),
  files: z.array(z.object({
    path: z.string().describe("<lang>/<slug>.md"),
    markdown: z.string().describe("The article in the hush-seo Markdown format."),
    media: z.array(z.object({
      path: z.string().describe("<lang>/media/<slug>/<name>"),
      sha256: z.string(),
      contentType: z.string(),
    })),
  })),
  redirects: z.array(z.object({
    from: z.string().describe("A former address of a published post, such as /blog/old-slug"),
    to: z.string().describe("Its current address"),
  })).describe("Former addresses of published posts (a language or slug changed while live): the website answers each with a 301 to the current address, and links to them lead there."),
  unlinked: z.array(z.string()).describe("Addresses of posts not on the website (taken off it, or not live yet) that the exported posts link to: the website renders those links as their words, without a link, until the post is back or the link is edited."),
}).openapi("SiteExport");

export function siteRoutes(cms: Cms) {
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });
  app.use("/v1/site/export", requireScope(cms.db, "posts:read"));
  app.use("/v1/media/:sha256", requireScope(cms.db, "posts:read"));
  app.use("/v1/media/:sha256/thumbnail", requireScope(cms.db, "posts:read"));

  app.openapi(createRoute({
    method: "get", path: "/v1/site/revision", operationId: "getSiteRevision", tags: ["Site"],
    description: "The current site revision as plain text. Public: it reveals only a count of changes.",
    responses: { 200: { description: "The revision", content: { "text/plain": { schema: z.string() } } } },
  }), async (context) => {
    const [state] = await cms.db.select({ revision: siteState.revision }).from(siteState);
    return context.text(`${state!.revision}\n`, 200, { "cache-control": "no-store" });
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/site/export", operationId: "exportSite", tags: ["Site"], security,
    description: "Every published post as a hush-seo Markdown file, with the images it references, the redirects from former addresses and the links to posts not on the site. The website build writes these files into a content directory.",
    responses: { 200: json(exportSchema, "The published posts"), ...auth },
  }), async (context) => context.json(await exportSite(cms.db), 200));

  app.openapi(createRoute({
    method: "get", path: "/v1/media/{sha256}", operationId: "getMediaOriginal", tags: ["Site"], security,
    request: { params: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }) },
    responses: {
      200: { description: "The original image as uploaded", content: { "image/png": { schema: z.string().openapi({ type: "string", format: "binary" }) } } },
      ...auth,
      404: json(errorSchema, "No image with this hash"),
    },
  }), async (context) => {
    const { sha256 } = context.req.valid("param");
    const [row] = await cms.db.select({ contentType: media.contentType }).from(media).where(eq(media.sha256, sha256)).limit(1);
    const bytes = row && await cms.media.get(originalKey(sha256));
    if (!row || !bytes) return context.json({ error: { code: "not_found", message: "No image with this hash." } }, 404);
    return context.body(bytes as Uint8Array<ArrayBuffer>, 200, { "content-type": row.contentType, "cache-control": "private, max-age=31536000, immutable" });
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/media/{sha256}/thumbnail", operationId: "getMediaThumbnail", tags: ["Site"], security,
    description: "The image as an 800px-wide WebP, for the admin's lists: a post's title image, also while the website has not built a published post's card yet. Made once, then kept.",
    request: { params: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }) },
    responses: {
      200: { description: "The thumbnail", content: { "image/webp": { schema: z.string().openapi({ type: "string", format: "binary" }) } } },
      ...auth,
      404: json(errorSchema, "No image with this hash"),
    },
  }), async (context) => {
    const bytes = await mediaThumbnail(cms, context.req.valid("param").sha256);
    if (!bytes) return context.json({ error: { code: "not_found", message: "No image with this hash." } }, 404);
    return context.body(bytes as Uint8Array<ArrayBuffer>, 200, { "content-type": "image/webp", "cache-control": "private, max-age=31536000, immutable" });
  });

  // Rendered images for the admin's preview, by their content-hashed names
  // (the published site serves its own copies). Public like the site's.
  app.get("/blog/media/:file{[a-z0-9-]+\\.webp}", async (context) => {
    const bytes = await cms.media.get(`blog/media/${context.req.param("file")}`);
    if (!bytes) return context.json({ error: { code: "not_found", message: "No such image." } }, 404);
    return context.body(bytes as Uint8Array<ArrayBuffer>, 200, { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable" });
  });

  return app;
}
