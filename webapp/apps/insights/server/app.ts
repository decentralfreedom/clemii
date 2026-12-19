// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Insights at insights.clemii.com: the owner's dashboard. Signed out, only
// the health checks, the sign-in flow and its page answer; the page's
// scripts, styles and every API route need the owner's session. Nothing is
// indexed, framed or loaded from another origin.
import { OpenAPIHono } from "@hono/zod-openapi";
import { serveStatic } from "hono/bun";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { apiRoutes, validationHook, type ApiVariables } from "./api";
import { authRoutes, safeNext, type GitHubSignIn } from "./auth";
import type { Config } from "./config";
import type { Sources } from "./dashboard";
import { currentOwner } from "./session";
import { faviconSvg, signInCss, signInPage } from "./sign-in-page";

export type AppOptions = {
  config: Config;
  sources: Sources;
  signIn: GitHubSignIn;
  /** The built page (dist), served only to the owner. */
  distDir?: string;
  isDraining?: () => boolean;
  /** Whether each CMS token has been checked to carry exactly its scope (token-check.ts); not ready until then. */
  isConfigured?: () => boolean;
  now?: () => Date;
};

const open = /^\/(health|auth)(\/|$)|^\/robots\.txt$/;

export function createApp({ config, sources, signIn, distDir, isDraining = () => false, isConfigured = () => true, now = () => new Date() }: AppOptions) {
  const app = new OpenAPIHono<{ Variables: ApiVariables }>({ defaultHook: validationHook });
  app.use("*", secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"],
      // Recharts positions its tooltip with style attributes.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"], connectSrc: ["'self'"], fontSrc: ["'self'"],
      objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
    },
    referrerPolicy: "no-referrer",
  }));
  app.use("*", async (context, next) => { await next(); context.header("x-robots-tag", "noindex, nofollow"); });
  // Every unsafe request must come from this origin, whatever its content type
  // (Hono's csrf() checks forms only, since JSON needs a CORS preflight that
  // Insights never allows); SameSite=Lax keeps the cookie off other sites' requests too.
  app.use("*", async (context, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(context.req.method) || context.req.header("origin") === config.publicUrl) return next();
    return context.json({ error: { code: "forbidden", message: "Refused: the request did not come from Insights." } }, 403);
  });
  app.onError((error, context) => {
    if (error instanceof HTTPException) return error.getResponse();
    console.error(JSON.stringify({ level: "error", message: error.message }));
    return context.json({ error: { code: "internal", message: "Something went wrong." } }, 500);
  });

  app.get("/health/live", (context) => context.json({ status: "ok" }));
  // Ready once the CMS tokens are checked, and while not draining. The CMS and the
  // counter answering are not part of it: the dashboard says when one does not,
  // which is better than no dashboard.
  app.get("/health/ready", (context) => {
    context.header("cache-control", "no-store");
    return isDraining() || !isConfigured() ? context.json({ status: "unavailable" }, 503) : context.json({ status: "ok" });
  });
  app.get("/robots.txt", (context) => context.text("User-agent: *\nDisallow: /\n"));
  app.get("/auth/sign-in.css", (context) => { context.header("cache-control", "public, max-age=3600"); return context.body(signInCss, 200, { "content-type": "text/css; charset=utf-8" }); });
  app.get("/auth/favicon.svg", (context) => { context.header("cache-control", "public, max-age=86400"); return context.body(faviconSvg, 200, { "content-type": "image/svg+xml" }); });
  app.route("/", authRoutes(config, signIn));

  // Everything else is the owner's.
  app.use("*", async (context, next) => {
    if (open.test(context.req.path)) return next();
    const owner = currentOwner(context, config.sessionSecret, config.allowedGithubIds, now().getTime());
    if (owner) {
      context.set("owner", owner);
      return next();
    }
    context.header("cache-control", "no-store");
    if (context.req.path.startsWith("/api/")) return context.json({ error: { code: "unauthorized", message: "Sign in first." } }, 401);
    // A page asked for by a browser gets the sign-in page; a file of the page gets nothing.
    if (context.req.method === "GET" && !/\.[a-z0-9]+$/i.test(context.req.path)) {
      return context.html(signInPage({ next: safeNext(context.req.path + (new URL(context.req.url).search)) }), 401);
    }
    return context.text("Sign in first.", 401);
  });
  app.route("/", apiRoutes(sources, now));
  app.openAPIRegistry.registerComponent("securitySchemes", "session", { type: "apiKey", in: "cookie", name: "__Host-insights_session" });
  app.doc31("/api/openapi.json", { openapi: "3.1.0", info: { title: "clemii Insights", version: "1.0.0" }, security: [{ session: [] }] });

  if (distDir) {
    app.use("/assets/*", serveStatic({ root: distDir, onFound: (_path, found) => { found.header("cache-control", "private, max-age=31536000, immutable"); } }));
    app.get("/favicon.svg", (context) => { context.header("cache-control", "private, max-age=86400"); return context.body(faviconSvg, 200, { "content-type": "image/svg+xml" }); });
    app.get("*", async (context) => {
      if (context.req.path.startsWith("/api/") || /^\/assets\/|\.[a-z0-9]+$/i.test(context.req.path)) {
        context.header("cache-control", "no-store");
        return context.text("Not found.", 404);
      }
      context.header("cache-control", "no-store");
      return context.html(await Bun.file(`${distDir}/index.html`).text());
    });
  }
  return app;
}
