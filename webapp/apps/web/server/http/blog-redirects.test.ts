// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { registerBlogRedirects } from "./blog-redirects";

test("WEB-BLOG-REDIRECT a former article address answers 301 straight to the current one, with its query; other paths pass", async () => {
  const app = new Hono();
  registerBlogRedirects(app, { "/blog/old-name": "/blog/new-name", "/de/blog/alter-name": "/de/blog/neuer-name" });
  app.get("*", (context) => context.text("page"));
  for (const [path, location] of <Array<[string, string]>>[
    ["/blog/old-name", "/blog/new-name"],
    ["/blog/old-name/?utm_source=x", "/blog/new-name?utm_source=x"],
    ["/de/blog/alter-name", "/de/blog/neuer-name"],
  ]) {
    const response = await app.request(path);
    expect([response.status, response.headers.get("location"), response.headers.get("cache-control")]).toEqual([301, location, "no-cache, must-revalidate"]);
  }
  expect((await app.request("/blog/old-name", { method: "HEAD" })).status).toBe(301);
  expect(await (await app.request("/blog/new-name")).text()).toBe("page");
});
