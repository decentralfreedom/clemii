// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Short links (PRD: short links): go.clemii.com/<code> sends the visitor on to
// the tracked link's tagged address on the website, so a shared link reads
// clean while its visits count as the tagged link's. The short host is a door
// with one purpose: registered first, it answers GET and HEAD for a code and
// nothing else, so no other middleware or route of the CMS runs for it; the
// admin's own host never redirects.
import type { MiddlewareHandler } from "hono";
import type { Database } from "../db/client";
import { shortLinkTarget } from "../links/service";

export function shortLinkHost(db: Database, shortLinkUrl: string, siteUrl: string): MiddlewareHandler {
  const host = new URL(shortLinkUrl).host;
  const home = new URL("/", siteUrl).toString();
  return async (context, next) => {
    if (new URL(context.req.url).host !== host) return next();
    const response = await answer(context.req.method, context.req.path);
    // Never cached, so every visit asks again and lands tagged; the website sees
    // our origin as the referrer, the tags carry the rest. Set here because the
    // CMS's secure headers never run for this host.
    response.headers.set("cache-control", "no-store");
    response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
    response.headers.set("x-robots-tag", "noindex, nofollow");
    response.headers.set("x-content-type-options", "nosniff");
    response.headers.set("strict-transport-security", "max-age=15552000; includeSubDomains");
    return response;
  };

  async function answer(method: string, path: string) {
    if (method !== "GET" && method !== "HEAD") return new Response("Not found", { status: 404 });
    // One segment, as typed or with a trailing slash; anything deeper is no code.
    const segment = /^\/([^/]*)\/?$/.exec(path)?.[1];
    if (segment === undefined) return new Response("Not found", { status: 404 });
    // Unknown, mistyped or empty: the home page, which is where the visitor was going.
    const target = (segment && await shortLinkTarget(db, segment.toLowerCase(), siteUrl)) || home;
    return new Response(null, { status: 302, headers: { location: target } });
  }
}
