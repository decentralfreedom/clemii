// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Former addresses of blog articles (a slug or language changed in the CMS;
// shared/blog-redirects.generated.ts) answer with a permanent redirect straight
// to the current address, keeping the query string, as Google advises for
// moved URLs: 301, to the final URL, never a chain. Registered before the pages
// and static files, so an old path never renders the not-found page.
import type { Env, Hono } from "hono";
import { HTML_CACHE_CONTROL } from "./cache-policy";

export function registerBlogRedirects<E extends Env>(app: Hono<E>, redirects: Readonly<Record<string, string>>) {
  for (const [from, to] of Object.entries(redirects)) {
    // Revalidated like a page: a post may move back to an old address, and a browser must not keep the old redirect.
    app.on(["GET", "HEAD"], [from, `${from}/`], (context) => {
      context.header("cache-control", HTML_CACHE_CONTROL);
      return context.redirect(`${to}${new URL(context.req.url).search}`, 301);
    });
  }
}
