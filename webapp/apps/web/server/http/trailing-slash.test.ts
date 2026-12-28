// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { sitePages } from "../../shared/site";
import { registerTrailingSlashRedirects } from "./trailing-slash";

test("SEARCH-006 every page redirects its address with a trailing slash once and permanently, keeping the query", async () => {
  const app = new Hono();
  registerTrailingSlashRedirects(app, Object.keys(sitePages));
  for (const path of Object.keys(sitePages)) app.get(path, (context) => context.text("page"));
  for (const path of Object.keys(sitePages).filter((path) => path !== "/")) {
    for (const method of ["GET", "HEAD"]) {
      const response = await app.request(`${path}/?utm_source=x&q=a%20b`, { method });
      expect([path, response.status, response.headers.get("location"), response.headers.get("cache-control")])
        .toEqual([path, 301, `${path}?utm_source=x&q=a%20b`, "no-cache, must-revalidate"]);
    }
    expect((await app.request(path)).status).toBe(200);
  }
  expect((await app.request("/")).status).toBe(200);
  // Only the catalogue's paths, exactly: nothing from the request becomes the target.
  for (const path of ["//evil.example/", "//evil.example/mic-test/", "//mic-test/", "/mic-test//", "/%2Fevil.example/", "/unknown/", "/p/x/", "/s/x/", "/v1/x/"]) {
    const response = await app.request(`https://clemii.com${path}`);
    expect([path, response.status, response.headers.get("location")]).toEqual([path, 404, null]);
  }
  expect((await app.request("/mic-test/", { method: "POST" })).status).toBe(404);
});
