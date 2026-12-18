// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-026: the admin reloads into a new build only once the server names one,
// never for a script the browser cancelled as the owner left the page.
import { describe, expect, test } from "bun:test";
import { isNewBuild, isStaleBuild } from "./app-error";

const origin = "https://cms.example";
const running = `${origin}/assets/index-0ld8uild.js`;
const page = (entry: string) => `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body><div id="root"></div></body></html>`;
const serving = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;

describe("isNewBuild", () => {
  test("after a deploy the admin's page names another entry script", async () => {
    expect(await isNewBuild(running, serving(page("/assets/index-n3wbu1ld.js")), origin)).toBe(true);
  });

  test("the same build is still served: a failed script was cancelled or lost, no deploy", async () => {
    expect(await isNewBuild(running, serving(page("/assets/index-0ld8uild.js")), origin)).toBe(false);
  });

  test("a request that cannot finish, as when the page is being left or offline, is no deploy", async () => {
    const cancelled = (async () => { throw new TypeError("Load failed"); }) as unknown as typeof fetch;
    expect(await isNewBuild(running, cancelled, origin)).toBe(false);
  });

  test("a failing server or a page without an entry script is no deploy", async () => {
    expect(await isNewBuild(running, serving("Bad gateway", 502), origin)).toBe(false);
    expect(await isNewBuild(running, serving("<!doctype html><p>Maintenance</p>"), origin)).toBe(false);
    expect(await isNewBuild(undefined, serving(page("/assets/index-n3wbu1ld.js")), origin)).toBe(false);
  });

  test("it asks the server itself for the page, never a cache", async () => {
    let asked: [unknown, RequestInit | undefined] | undefined;
    const request = (async (url: unknown, init?: RequestInit) => { asked = [url, init]; return new Response(page("/assets/index-0ld8uild.js")); }) as unknown as typeof fetch;
    await isNewBuild(running, request, origin);
    expect(asked?.[0]).toBe("/");
    expect(asked?.[1]).toMatchObject({ cache: "no-store" });
  });
});

test("Safari's, Chromium's and Firefox's words for a script that failed to load", () => {
  expect(isStaleBuild(new TypeError("Importing a module script failed."))).toBe(true);
  expect(isStaleBuild(new TypeError("Failed to fetch dynamically imported module: https://cms.example/assets/x.js"))).toBe(true);
  expect(isStaleBuild(new TypeError("error loading dynamically imported module"))).toBe(true);
  expect(isStaleBuild(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
  expect(isStaleBuild(new Error("Request failed with status 500"))).toBe(false);
});
