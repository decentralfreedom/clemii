// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-INSIGHTS-001 to 005: what the Insights dashboard reads and changes
// (PRD: privacy-first usage counts, R5), through tokens that can do nothing else.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import { auditLog, trafficPageDaily, trafficSiteDaily, trafficSourceDaily, trafficState } from "../src/db/schema";
import { createDraft } from "../src/posts/service";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";

describe.skipIf(!serverUrl)("the Insights dashboard's access", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: ReturnType<typeof createApp>;
  let owner = "";
  let analytics = "";
  let links = "";
  let annotate = "";
  let draft = "";

  beforeAll(async () => {
    database = await createTestDatabase();
    const cms = { db: database.db, media: new LocalObjectStore(await mkdtemp(join(tmpdir(), "hush-cms-insights-"))) };
    app = createApp(cms, { siteUrl: "https://clemii.com", shortLinkUrl: "https://go.clemii.com" });
    owner = await ownerSession(database.db);
    analytics = await createToken(database.db, { name: "insights-read", scopes: ["analytics:read"] }, systemActor("test"));
    links = await createToken(database.db, { name: "insights-links", scopes: ["links:write"] }, systemActor("test"));
    annotate = await createToken(database.db, { name: "insights-annotations", scopes: ["annotations:write"] }, systemActor("test"));
    draft = (await createDraft(cms.db, validPost(), systemActor("test"))).id;
    const db = database.db;
    await db.insert(trafficState).values({ id: 1, importedAt: new Date("2026-12-16T09:00:00Z"), importedFrom: "2026-12-01", importedThrough: "2026-12-15" });
    await db.insert(trafficSiteDaily).values([
      { date: "2026-12-01", pageviews: 40, downloads: 3 },
      { date: "2026-12-13", pageviews: 900, downloads: 96 },
      { date: "2026-12-15", pageviews: 120, downloads: 9 },
    ]);
    await db.insert(trafficPageDaily).values([
      { date: "2026-12-13", path: "/", postId: null, pageType: "home", pageviews: 700, downloads: 80 },
      { date: "2026-12-13", path: "/blog/a", postId: null, pageType: "other", pageviews: 100, downloads: 6 },
      { date: "2026-12-13", path: "/blog/b", postId: null, pageType: "other", pageviews: 100, downloads: 10 },
    ]);
    await db.insert(trafficSourceDaily).values([
      { date: "2026-12-13", path: "/", postId: null, pageType: "home", channel: "organicSocial", source: "producthunt", medium: "social", campaign: "launch", content: "", pageviews: 500, downloads: 60 },
      { date: "2026-12-13", path: "/", postId: null, pageType: "home", channel: "direct", source: "", medium: "", campaign: "", content: "", pageviews: 200, downloads: 0 },
    ]);
  });
  afterAll(async () => { await database.drop(); });

  const call = async (method: string, path: string, credential: string, body?: unknown) => {
    const response = await app.request(path, { method, headers: { ...credentials(credential), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: response.status === 204 ? {} : await response.json() as Record<string, any> };
  };

  test("CMS-INSIGHTS-001 analytics:read reads the site's numbers, links and annotations, and nothing of the posts", async () => {
    for (const path of ["/v1/traffic", "/v1/traffic/sources", "/v1/traffic/pages", "/v1/traffic/flow", "/v1/blog", "/v1/search", "/v1/links",
      "/v1/annotations", "/v1/analytics/daily?from=2026-12-01&to=2026-12-15"]) {
      expect({ path, status: (await call("GET", path, analytics)).status }).toEqual({ path, status: 200 });
    }
    for (const [method, path] of [["GET", "/v1/posts"], ["GET", `/v1/posts/${draft}`], ["GET", `/v1/posts/${draft}/traffic`], ["GET", `/v1/posts/${draft}/search`],
      ["GET", "/v1/goals"], ["GET", "/v1/sets"], ["POST", "/v1/posts"], ["POST", "/v1/links"], ["POST", "/v1/annotations"], ["GET", "/v1/tokens"], ["GET", "/v1/audit"]] as const) {
      expect({ method, path, status: (await call(method, path, analytics, method === "POST" ? {} : undefined)).status }).toEqual({ method, path, status: 403 });
    }
  });

  test("CMS-INSIGHTS-002 links:write makes, shortens and archives links, audit-logged under the token, and touches nothing else", async () => {
    const made = await call("POST", "/v1/links", links, { name: "Newsletter December", path: "/", sharedOn: "newsletter", campaign: "december-2026" });
    expect(made).toMatchObject({ status: 201, body: { source: "newsletter", medium: "email", shortUrl: expect.stringMatching(/^https:\/\/go\.clemii\.com\/[a-z0-9]{6}$/) } });
    // A code is never given twice, and a link has only one.
    expect((await call("POST", `/v1/links/${made.body.id}/short-code`, links, { shortCode: "another" })).status).toBe(409);
    expect((await call("DELETE", `/v1/links/${made.body.id}`, links)).status).toBe(200);
    const entries = (await database.db.select().from(auditLog)).filter((entry) => entry.action.startsWith("link."));
    expect(entries.map((entry) => [entry.action, entry.actor])).toEqual([["link.created", "token:insights-links"], ["link.archived", "token:insights-links"]]);
    for (const [method, path] of [["GET", "/v1/links"], ["GET", "/v1/posts"], ["POST", "/v1/posts"], ["POST", "/v1/annotations"], ["GET", "/v1/traffic"]] as const) {
      expect({ method, path, status: (await call(method, path, links, method === "POST" ? {} : undefined)).status }).toEqual({ method, path, status: 403 });
    }
  });

  test("CMS-INSIGHTS-003 annotations: the launch is there from the start; annotations:write adds, edits and deletes them, each audit-logged", async () => {
    const listed = await call("GET", "/v1/annotations", analytics);
    expect(listed.body.annotations).toEqual([expect.objectContaining({ date: "2026-12-13", title: "Product Hunt launch", createdBy: "migration" })]);
    const added = await call("POST", "/v1/annotations", annotate, { date: "2026-12-10", title: "  Alpha 14 released  " });
    expect(added).toMatchObject({ status: 201, body: { date: "2026-12-10", title: "Alpha 14 released", createdBy: "token:insights-annotations" } });
    const edited = await call("PATCH", `/v1/annotations/${added.body.id}`, annotate, { date: "2026-12-11" });
    expect(edited).toMatchObject({ status: 200, body: { date: "2026-12-11", title: "Alpha 14 released" } });
    expect((await call("GET", "/v1/annotations", owner)).body.annotations.map((row: { date: string }) => row.date)).toEqual(["2026-12-11", "2026-12-13"]);
    expect((await call("DELETE", `/v1/annotations/${added.body.id}`, annotate)).status).toBe(204);
    expect((await call("DELETE", `/v1/annotations/${added.body.id}`, annotate)).status).toBe(404);
    const entries = (await database.db.select().from(auditLog)).filter((entry) => entry.action.startsWith("annotation."));
    expect(entries.map((entry) => [entry.action, entry.subject])).toEqual([
      ["annotation.created", "2026-12-10: Alpha 14 released"],
      ["annotation.edited", "2026-12-10: Alpha 14 released → 2026-12-11: Alpha 14 released"],
      ["annotation.deleted", "2026-12-11: Alpha 14 released"],
    ]);
    // The owner's audit history counts annotations as content work.
    const history = await call("GET", "/v1/audit?area=posts", owner);
    expect(history.body.entries.some((entry: { action: string }) => entry.action === "annotation.deleted")).toBe(true);
  });

  test("CMS-INSIGHTS-004 annotations are one short line on a real day; a token without the scope cannot change them", async () => {
    for (const body of [{ date: "2026-12-32", title: "x" }, { date: "2026-12-10", title: "" }, { date: "2026-12-10", title: "a\nb" }, { date: "2026-12-10", title: "x".repeat(81) }]) {
      expect((await call("POST", "/v1/annotations", annotate, body)).status).toBe(400);
    }
    expect((await call("POST", "/v1/annotations", links, { date: "2026-12-10", title: "x" })).status).toBe(403);
    expect((await call("POST", "/v1/annotations", analytics, { date: "2026-12-10", title: "x" })).status).toBe(403);
    expect((await call("GET", "/v1/annotations", annotate)).status).toBe(403);
  });

  test("CMS-INSIGHTS-005 /v1/analytics/daily: every day of a chosen range, per page type and tagged link, with the coverage", async () => {
    const daily = await call("GET", "/v1/analytics/daily?from=2026-12-02&to=2026-12-20", analytics);
    expect(daily).toMatchObject({ status: 200, body: {
      from: "2026-12-02", to: "2026-12-20",
      coverage: { from: "2026-12-01", to: "2026-12-15", importedAt: "2026-12-16T09:00:00.000Z" },
      days: [{ date: "2026-12-13", pageviews: 900, downloads: 96 }, { date: "2026-12-15", pageviews: 120, downloads: 9 }],
      pageTypes: [{ date: "2026-12-13", pageType: "home", pageviews: 700, downloads: 80 }, { date: "2026-12-13", pageType: "other", pageviews: 200, downloads: 16 }],
      // Rows without downloads are left out.
      attributedDownloads: [{ date: "2026-12-13", pageType: "home", channel: "organicSocial", source: "producthunt", medium: "social", campaign: "launch", content: "", downloads: 60 }],
    } });
    expect((await call("GET", "/v1/analytics/daily?from=2026-12-15&to=2026-12-01", analytics)).status).toBe(400);
    // The blog's funnel and the links end on a chosen day too, so a dashboard compares periods.
    const blog = await call("GET", "/v1/blog?since=2026-12-01&until=2026-12-10", analytics);
    expect(blog.status).toBe(200);
    const links = await call("GET", "/v1/links?since=2026-12-02&until=2026-12-10&days=3650", analytics);
    expect(links.body).toMatchObject({ from: "2026-12-02", to: "2026-12-10" });
    expect((await call("GET", "/v1/links?since=2026-11-01&until=2026-11-20&days=3650", analytics)).body).toMatchObject({ from: null, to: null });
    expect((await call("GET", "/v1/analytics/daily?from=2024-01-01&to=2026-12-01", analytics)).status).toBe(400);
    expect((await call("GET", "/v1/analytics/daily?from=2026-12-01", analytics)).status).toBe(400);
    expect((await call("GET", "/v1/analytics/daily?from=2026-12-01&to=2026-12-15", "")).status).toBe(401);
  });
});
