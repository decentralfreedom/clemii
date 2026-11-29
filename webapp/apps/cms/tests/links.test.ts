// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-LINKS-001 to 006: tracked links (PRD: tracked links) and their short links (PRD: short links).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { createToken, systemActor } from "../src/auth/tokens";
import { auditLog, trackedLinks, trafficSourceDaily, trafficState } from "../src/db/schema";
import { createDraft, publishPost } from "../src/posts/service";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("tracked links", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: ReturnType<typeof createApp>;
  let owner = "";
  let reader = "";
  let post = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    const cms = { db: database.db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "hush-cms-links-"))) };
    app = createApp(cms, { siteUrl: "https://behu.sh", shortLinkUrl: "https://go.clemii.com" });
    owner = await ownerSession(database.db);
    reader = await createToken(database.db, { name: "reader", scopes: ["posts:read"] }, systemActor("test"));
    const draft = await createDraft(cms.db, validPost({ slug: "dictate-on-mac", keyword: "dictate on mac" }), systemActor("test"));
    post = (await publishPost(cms, draft.id, systemActor("test"))).id;
  });
  afterAll(async () => { await database.drop(); });

  const call = async (method: string, path: string, body?: unknown, credential = owner) => {
    const response = await app.request(path, { method, headers: { ...credentials(credential), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };

  test("CMS-LINKS-001 makes a link whose tags follow from where it is shared, with the whole address to share", async () => {
    const reddit = await call("POST", "/v1/links", { name: "r/macapps launch post", path: "/blog/dictate-on-mac", sharedOn: "reddit", campaign: "launch-2026-12" });
    expect(reddit).toMatchObject({ status: 201, body: {
      path: "/blog/dictate-on-mac", postId: post, source: "reddit", medium: "social", campaign: "launch-2026-12", content: "",
      query: "?utm_source=reddit&utm_medium=social&utm_campaign=launch-2026-12",
      url: "https://behu.sh/blog/dictate-on-mac?utm_source=reddit&utm_medium=social&utm_campaign=launch-2026-12",
    } });
    // A creator's own name is the source; the home page is a destination too.
    const creator = await call("POST", "/v1/links", { name: "Anna's video", path: "/", sharedOn: "creator", who: "creator-anna", campaign: "launch-2026-12", content: "video-description" });
    expect(creator.body).toMatchObject({ source: "creator-anna", medium: "social", postId: null, url: "https://behu.sh/?utm_source=creator-anna&utm_medium=social&utm_campaign=launch-2026-12&utm_content=video-description" });
    expect((await database.db.select().from(auditLog)).filter((entry) => entry.action === "link.created")).toHaveLength(2);
  });

  test("CMS-LINKS-002 keeps the tags clean: fixed places, lowercase words, one link per page and tags", async () => {
    expect((await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "creator", campaign: "launch" })).status).toBe(422);
    expect((await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "creator", who: "Anna Smith", campaign: "launch" })).status).toBe(422);
    expect((await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "reddit", campaign: "Launch 2026" })).status).toBe(400);
    expect((await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "myspace", campaign: "launch" })).status).toBe(400);
    expect((await call("POST", "/v1/links", { name: "x", path: "https://evil.example/", sharedOn: "reddit", campaign: "launch" })).status).toBe(422);
    expect((await call("POST", "/v1/links", { name: "x", path: "//evil.example/", sharedOn: "reddit", campaign: "launch" })).status).toBe(422);
    const again = await call("POST", "/v1/links", { name: "the same again", path: "/blog/dictate-on-mac", sharedOn: "reddit", campaign: "launch-2026-12" });
    expect(again).toMatchObject({ status: 409, body: { error: { code: "link_exists" } } });
    // Reading needs posts:read, making a link posts:write.
    expect((await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "reddit", campaign: "other" }, reader)).status).toBe(403);
    expect((await call("GET", "/v1/links", undefined, reader)).status).toBe(200);
  });

  test("CMS-LINKS-003 lists each link with its page views and downloads, and archives one without losing its numbers", async () => {
    await database.db.insert(trafficState).values({ id: 1, importedAt: new Date(), importedFrom: "2026-11-15", importedThrough: "2026-11-21" });
    await database.db.insert(trafficSourceDaily).values([
      { date: "2026-11-20", path: "/blog/dictate-on-mac", postId: post, pageType: "post", channel: "organicSocial", source: "reddit", medium: "social", campaign: "launch-2026-12", content: "", pageviews: 12, downloads: 3 },
      { date: "2026-11-21", path: "/blog/dictate-on-mac", postId: post, pageType: "post", channel: "organicSocial", source: "reddit", medium: "social", campaign: "launch-2026-12", content: "", pageviews: 5, downloads: 1 },
      // Same tags on another page: not this link's.
      { date: "2026-11-21", path: "/", postId: null, pageType: "home", channel: "organicSocial", source: "reddit", medium: "social", campaign: "launch-2026-12", content: "", pageviews: 7, downloads: 0 },
    ]);
    const { body } = await call("GET", "/v1/links?days=7", undefined, reader);
    expect(body).toMatchObject({ from: "2026-11-15", to: "2026-11-21" });
    const reddit = body.links.find((link: { source: string }) => link.source === "reddit");
    expect(reddit).toMatchObject({ pageviews: 17, downloads: 4 });
    expect(body.links.find((link: { source: string }) => link.source === "creator-anna")).toMatchObject({ pageviews: 0, downloads: 0 });

    expect((await call("DELETE", `/v1/links/${reddit.id}`)).body).toMatchObject({ id: reddit.id, archivedAt: expect.any(String), pageviews: 0 });
    expect((await call("GET", "/v1/links")).body.links.map((link: { source: string }) => link.source)).toEqual(["creator-anna"]);
    expect((await call("GET", "/v1/links?archived=true&days=7")).body.links.find((link: { id: string }) => link.id === reddit.id)).toMatchObject({ pageviews: 17 });
    expect((await call("DELETE", `/v1/links/${reddit.id}`)).status).toBe(404);
    expect((await database.db.select().from(auditLog)).filter((entry) => entry.action === "link.archived")).toHaveLength(1);
  });

  test("CMS-LINKS-004 gives every new link a short code, chosen or drawn, never reused; an older link gets one once", async () => {
    const chosen = await call("POST", "/v1/links", { name: "Demo video", path: "/", sharedOn: "youtube", campaign: "demo-video-2026-12", content: "demo-90s", shortCode: "yt-demo" });
    expect(chosen).toMatchObject({ status: 201, body: { shortCode: "yt-demo", shortUrl: "https://go.clemii.com/yt-demo" } });
    const drawn = await call("POST", "/v1/links", { name: "Short", path: "/", sharedOn: "youtube", campaign: "demo-video-2026-12", content: "short-13s" });
    expect(drawn.body.shortCode).toMatch(/^[a-hj-km-np-z2-9]{6}$/);
    // Taken (archived ones too), malformed, or with a hyphen at an end: refused, nothing written.
    const taken = await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "x", campaign: "launch", shortCode: "yt-demo" });
    expect(taken).toMatchObject({ status: 409, body: { error: { code: "short_code_taken" } } });
    for (const shortCode of ["Yt Demo", "a", "-demo", "demo-", "yt/demo", "x".repeat(49)]) {
      expect((await call("POST", "/v1/links", { name: "x", path: "/", sharedOn: "x", campaign: "launch", shortCode })).status).toBe(400);
    }
    expect((await database.db.select().from(trackedLinks)).filter((link) => link.source === "x")).toHaveLength(0);

    // A link made before short links has none, until it is given one; then it keeps it.
    const [older] = await database.db.insert(trackedLinks).values({ name: "Old", path: "/", sharedOn: "linkedin", source: "linkedin", medium: "social", campaign: "launch", content: "", createdBy: "test" }).returning();
    expect((await call("GET", "/v1/links")).body.links.find((link: { id: string }) => link.id === older!.id)).toMatchObject({ shortCode: null, shortUrl: null });
    expect((await call("POST", `/v1/links/${older!.id}/short-code`, { shortCode: "yt-demo" })).body.error.code).toBe("short_code_taken");
    expect((await call("POST", `/v1/links/${older!.id}/short-code`, { shortCode: "linkedin-launch" }, reader)).status).toBe(403);
    expect(await call("POST", `/v1/links/${older!.id}/short-code`, { shortCode: "linkedin-launch" })).toMatchObject({ status: 200, body: { shortUrl: "https://go.clemii.com/linkedin-launch" } });
    expect((await call("POST", `/v1/links/${older!.id}/short-code`, { shortCode: "other" })).body.error.code).toBe("link_has_short_code");
    expect((await database.db.select().from(auditLog)).filter((entry) => entry.action === "link.shortened")).toHaveLength(1);
  });

  test("CMS-LINKS-005 the short host sends a code on to its tagged page and does nothing else", async () => {
    const visit = (url: string, init?: RequestInit) => app.request(url, init);
    const demo = await visit("https://go.clemii.com/yt-demo");
    expect(demo.status).toBe(302);
    expect(demo.headers.get("location")).toBe("https://behu.sh/?utm_source=youtube&utm_medium=social&utm_campaign=demo-video-2026-12&utm_content=demo-90s");
    expect(demo.headers.get("cache-control")).toBe("no-store");
    expect(demo.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(demo.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(demo.headers.get("set-cookie")).toBeNull();
    // Typed in capitals or with a trailing slash, and HEAD, the same.
    expect((await visit("https://go.clemii.com/YT-Demo/")).headers.get("location")).toBe(demo.headers.get("location"));
    expect((await visit("https://go.clemii.com/yt-demo", { method: "HEAD" })).status).toBe(302);
    // An archived link keeps leading to its page.
    const archived = (await call("GET", "/v1/links?archived=true")).body.links.find((link: { archivedAt: string | null }) => link.archivedAt);
    expect((await visit(`https://go.clemii.com/${archived.shortCode}`)).headers.get("location")).toBe(archived.url);

    // Nothing from the request can lead anywhere but the website: unknown or odd codes go home.
    for (const path of ["/", "/nope", "/%2F%2Fevil.example", "/@evil.example", "/%5Cevil.example", "/https:evil.example", "/..%2F"]) {
      const response = await visit(`https://go.clemii.com${path}`);
      expect([response.status, response.headers.get("location")]).toEqual([302, "https://behu.sh/"]);
    }
    // The CMS's own pages are only more unknown codes there.
    for (const path of ["/health", "/openapi.json", "/robots.txt"]) expect((await visit(`https://go.clemii.com${path}`)).headers.get("location")).toBe("https://behu.sh/");
    // Deeper paths and other methods do not exist on the short host, signed in or not.
    for (const [path, method] of [["/v1/links", "GET"], ["/v1/links/x/short-code", "POST"], ["//evil.example/x", "GET"], ["/yt-demo", "POST"], ["/yt-demo", "DELETE"]] as const) {
      expect((await visit(`https://go.clemii.com${path}`, { method, headers: credentials(owner) })).status).toBe(404);
    }
    // And the CMS's own host never redirects a code.
    expect((await visit("https://cms.clemii.com/yt-demo")).status).not.toBe(302);
  });
});

test("CMS-LINKS-006 the short host is configured as its own HTTPS origin, leading only to the website", () => {
  const base = { CMS_DATABASE_URL: "postgresql://x", NODE_ENV: "test" };
  const site = { CMS_SITE_URL: "https://clemii.com", CMS_COOLIFY_URL: "https://coolify.example", CMS_COOLIFY_TOKEN: "t", CMS_COOLIFY_WEBSITE_UUID: "u" };
  expect(loadConfig(base).shortLinkUrl).toBeUndefined();
  expect(loadConfig({ ...base, ...site, CMS_SHORT_LINK_URL: "https://go.clemii.com" }).shortLinkUrl).toBe("https://go.clemii.com");
  expect(() => loadConfig({ ...base, CMS_SHORT_LINK_URL: "https://go.clemii.com" })).toThrow("CMS_SITE_URL is required");
  expect(() => loadConfig({ ...base, ...site, CMS_SHORT_LINK_URL: "http://go.clemii.com" })).toThrow("HTTPS");
  expect(() => loadConfig({ ...base, ...site, CMS_SHORT_LINK_URL: "https://go.clemii.com/l" })).toThrow("origin only");
  expect(() => loadConfig({ ...base, ...site, CMS_SHORT_LINK_URL: "https://clemii.com" })).toThrow("host of its own");
  expect(() => loadConfig({ ...base, ...site, CMS_PUBLIC_URL: "https://cms.clemii.com", CMS_ADMIN_GITHUB_IDS: "1", CMS_GITHUB_CLIENT_ID: "c", CMS_GITHUB_CLIENT_SECRET: "s", CMS_SHORT_LINK_URL: "https://cms.clemii.com" })).toThrow("host of its own");
});
