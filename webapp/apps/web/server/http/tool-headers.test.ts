// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { needsToolHeaders, siteContentSecurityPolicy, toolContentSecurityPolicy, toolHeaders } from "./tool-headers";

const site = "default-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

describe("the audio-to-text tool's headers", () => {
  test("change only connect-src, by adding the model origin, and script-src, by adding 'wasm-unsafe-eval'", () => {
    expect(toolContentSecurityPolicy()).toBe(site
      .replace("connect-src 'self'", "connect-src 'self' https://models.clemii.com")
      .replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'"));
    expect(toolContentSecurityPolicy("http://127.0.0.1:4174")).toContain("connect-src 'self' http://127.0.0.1:4174;");
  });

  test("apply to the two pages and the worker's files, nothing else", () => {
    for (const path of ["/audio-to-text", "/de/audio-transkribieren", "/tools/transcribe/transcribe.worker-abc.js", "/tools/transcribe/ort-wasm-simd-threaded-abc.wasm"]) expect(needsToolHeaders(path)).toBe(true);
    for (const path of ["/", "/audio-to-text/", "/audio-to-text-x", "/de", "/assets/index.js", "/tools", "/blog/audio-to-text", "/models/x.bin"]) expect(needsToolHeaders(path)).toBe(false);
  });

  test("replace the site's policy and add cross-origin isolation behind hono/secure-headers", async () => {
    const app = new Hono();
    app.use("*", toolHeaders());
    app.use("*", secureHeaders({ contentSecurityPolicy: siteContentSecurityPolicy, crossOriginResourcePolicy: false }));
    app.get("*", (context) => context.text("ok"));
    const tool = await app.request("/audio-to-text");
    expect(tool.headers.get("content-security-policy")).toBe(toolContentSecurityPolicy());
    expect(tool.headers.get("cross-origin-embedder-policy")).toBe("require-corp");
    expect(tool.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    const other = await app.request("/about");
    expect(other.headers.get("content-security-policy")).toBe(site);
    expect(other.headers.get("cross-origin-embedder-policy")).toBeNull();
  });
});
