// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A local stand-in for the model's R2 host, for tests only: it serves the parts that
// `publish-transcription-model.ts prepare` wrote, from another origin, with what
// models.clemii.com sends (docs/operations/transcription-model.md): the bucket's CORS
// rule (GET and HEAD from the site's origin only) and the immutable cache header.
//
//   CLEMII_MODEL_PARTS_DIR=<dir> CLEMII_MODEL_PARTS_PORT=4174 CLEMII_SITE_ORIGIN=http://127.0.0.1:4173 bun scripts/models/serve-model-parts.ts
import { join, normalize } from "node:path";

const directory = process.env.CLEMII_MODEL_PARTS_DIR;
const site = process.env.CLEMII_SITE_ORIGIN ?? "http://127.0.0.1:4173";
if (!directory) throw new Error("CLEMII_MODEL_PARTS_DIR is required");

Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.CLEMII_MODEL_PARTS_PORT ?? 4174),
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    const cors: Record<string, string> = request.headers.get("origin") === site ? { "access-control-allow-origin": site, vary: "Origin" } : { vary: "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, HEAD" } });
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
    const key = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, "");
    if (key.startsWith("..") || !key.endsWith(".bin")) return new Response("not found", { status: 404, headers: cors });
    const file = Bun.file(join(directory, key));
    if (!(await file.exists())) return new Response("not found", { status: 404, headers: cors });
    return new Response(request.method === "HEAD" ? null : file, {
      headers: { ...cors, "content-type": "application/octet-stream", "content-length": String(file.size), "cache-control": "public, max-age=31536000, immutable" },
    });
  },
});
console.info(`Model parts from ${directory} for ${site}`);
