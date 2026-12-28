// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A page's address with a slash at its end (/de/, /mic-test/) answers with one
// permanent redirect to the page, keeping the query string, so a link typed or
// pasted that way works and search engines keep a single address. Only the
// catalogue's own pages redirect, each to its fixed path: no address from the
// request ever becomes the target, and unknown paths, files, the API and proof
// links are answered as before.
import type { Env, Hono } from "hono";
import { HTML_CACHE_CONTROL } from "./cache-policy";

export function registerTrailingSlashRedirects<E extends Env>(app: Hono<E>, paths: Iterable<string>) {
  for (const path of paths) {
    if (path === "/") continue;
    // Revalidated like the page, so no browser keeps the redirect for good (as http/blog-redirects.ts).
    app.on(["GET", "HEAD"], `${path}/`, (context) => {
      context.header("cache-control", HTML_CACHE_CONTROL);
      return context.redirect(`${path}${new URL(context.req.url).search}`, 301);
    });
  }
}
