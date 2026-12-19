// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-API: the contract of the owner's API and its sign-in, against the
// fake CMS and counter (tests/fixtures.ts) over their real HTTP contracts.
import { beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { allPacific, fakeCms, fakeCmsState, fakeCounter, fixtureTimeline, freshStart, fullCoverage, type FakeCmsState, type FixtureCoverage } from "../tests/fixtures";
import { createApp } from "./app";
import { httpCmsClient } from "./cms";
import { loadConfig } from "./config";
import { CounterError, httpCounterClient } from "./counter";
import { dashboardSchema, linkSchema } from "./schema";
import { decodeSession, encodeSession, sessionCookie } from "./session";
import { testEnvironment } from "./testing";
import { tokenProblems } from "./token-check";

const now = new Date();
const config = loadConfig({ ...testEnvironment, INSIGHTS_COUNTER_URL: "http://counter.test", INSIGHTS_COUNTER_TOKEN: "counter-token" });
const origin = config.publicUrl;
const owner = { githubUserId: 1, githubLogin: "owner" };
const cookie = (value = encodeSession(config.sessionSecret, owner, Date.now(), Date.now())) => `${sessionCookie}=${value}`;

let state: FakeCmsState;
let app: ReturnType<typeof createApp>;
const build = (counter = true, coverage: FixtureCoverage = fullCoverage) => {
  state = fakeCmsState(now, coverage);
  const cms = fakeCms(state);
  const counterApp = fakeCounter(now, "counter-token", coverage);
  const time = fixtureTimeline(now, coverage);
  app = createApp({
    config,
    sources: {
      cms: httpCmsClient(config.cms.url, config.cms.tokens, ((url: URL, init?: RequestInit) => cms.request(url.toString(), init)) as typeof fetch),
      counter: counter ? httpCounterClient("http://counter.test", "counter-token", ((url: URL, init?: RequestInit) => counterApp.request(url.toString(), init)) as typeof fetch) : null,
      releases: time.releases,
    },
    signIn: async (code) => {
      if (code === "owner") return { id: 1, login: "owner" };
      if (code === "stranger") return { id: 99, login: "stranger" };
      throw new Error("GitHub refused");
    },
  });
};
beforeEach(() => build());

const call = async (method: string, path: string, { body, session = cookie(), headers = {} }: { body?: unknown; session?: string | null; headers?: Record<string, string> } = {}) => {
  const response = await app.request(`${origin}${path}`, {
    method,
    headers: { ...(session ? { cookie: session } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...(method === "GET" ? {} : { origin }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: response.status, text, json, headers: response.headers };
};

/** Every count in a payload, as the browser receives it. */
function counts(value: unknown, path = ""): Array<[string, number]> {
  if (typeof value === "number") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => counts(item, `${path}[${index}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => counts(item, `${path}.${key}`));
  return [];
}

describe("INSIGHTS-API-001 signed out, nothing but the sign-in", () => {
  test("pages get the sign-in page without scripts; the API, files and documentation get 401", async () => {
    const page = await call("GET", "/", { session: null });
    expect(page.status).toBe(401);
    expect(page.text).toContain("Sign in with GitHub");
    expect(page.text).not.toContain("<script");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    for (const path of ["/api/v1/dashboard", "/api/v1/links", "/api/v1/me", "/api/openapi.json", "/assets/index.js", "/favicon.svg"]) {
      expect({ path, status: (await call("GET", path, { session: null })).status }).toEqual({ path, status: 401 });
    }
    expect((await call("GET", "/api/v1/dashboard", { session: null })).json).toEqual({ error: { code: "unauthorized", message: "Sign in first." } });
    expect((await call("GET", "/health/live", { session: null })).status).toBe(200);
    expect((await call("GET", "/health/ready", { session: null })).status).toBe(200);
  });

  test("a forged, expired or no longer allowed session is no session", async () => {
    const at = Date.now();
    const forged = encodeSession(Buffer.alloc(32, 9), owner, at, at);
    const idle = encodeSession(config.sessionSecret, owner, at - 13 * 3_600_000, at - 13 * 3_600_000);
    const old = encodeSession(config.sessionSecret, owner, at - 8 * 86_400_000, at - 60_000);
    const stranger = encodeSession(config.sessionSecret, { githubUserId: 99, githubLogin: "stranger" }, at, at);
    const tampered = `${Buffer.from(JSON.stringify({ id: 1, login: "owner", issued: at, seen: at + 1 })).toString("base64url")}.${cookie().split(".")[1]}`;
    for (const value of [forged, idle, old, stranger, tampered, "garbage", "a.b.c"]) {
      expect((await call("GET", "/api/v1/me", { session: `${sessionCookie}=${value}` })).status).toBe(401);
    }
    expect((await call("GET", "/api/v1/me")).json).toEqual({ login: "owner" });
  });

  test("sessions end after 12 hours without use and after a week at most", () => {
    const at = Date.parse("2026-12-18T10:00:00Z");
    const value = encodeSession(config.sessionSecret, owner, at, at);
    expect(decodeSession(config.sessionSecret, value, at + 11.9 * 3_600_000)).toBeDefined();
    expect(decodeSession(config.sessionSecret, value, at + 12.1 * 3_600_000)).toBeUndefined();
    const used = encodeSession(config.sessionSecret, owner, at, at + 6.9 * 86_400_000);
    expect(decodeSession(config.sessionSecret, used, at + 7 * 86_400_000 - 1000)).toBeDefined();
    expect(decodeSession(config.sessionSecret, used, at + 7 * 86_400_000 + 1000)).toBeUndefined();
  });
});

describe("INSIGHTS-API-002 the GitHub sign-in", () => {
  const flow = async () => {
    const start = await call("GET", "/auth/github?next=/links", { session: null });
    const location = new URL(start.headers.get("location")!);
    const cookies = start.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
    return { location, cookies, state: location.searchParams.get("state")! };
  };

  test("starts GitHub's code flow with state and PKCE, asking for no scope", async () => {
    const { location } = await flow();
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("redirect_uri")).toBe("https://insights.test/auth/github/callback");
    expect(location.searchParams.get("scope")).toBeNull();
  });

  test("the listed owner gets a __Host- session and lands where they were going; anyone else is refused", async () => {
    const owned = await flow();
    const done = await call("GET", `/auth/github/callback?code=owner&state=${owned.state}`, { session: owned.cookies });
    expect(done.status).toBe(302);
    expect(done.headers.get("location")).toBe("/links");
    const session = done.headers.getSetCookie().find((line) => line.startsWith(sessionCookie))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect((await call("GET", "/api/v1/me", { session: session.split(";")[0] })).json).toEqual({ login: "owner" });

    const strangers = await flow();
    const refused = await call("GET", `/auth/github/callback?code=stranger&state=${strangers.state}`, { session: strangers.cookies });
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("This GitHub account may not use clemii Insights.");
    expect(refused.headers.getSetCookie().some((line) => line.startsWith(`${sessionCookie}=`) && !line.includes("Max-Age=0"))).toBe(false);
  });

  test("a callback that did not start here, or that GitHub does not confirm, is refused", async () => {
    const started = await flow();
    expect((await call("GET", `/auth/github/callback?code=owner&state=other`, { session: started.cookies })).status).toBe(400);
    expect((await call("GET", `/auth/github/callback?code=owner&state=${started.state}`, { session: null })).status).toBe(400);
    expect((await call("GET", `/auth/github/callback?code=broken&state=${started.state}`, { session: started.cookies })).status).toBe(400);
  });

  test("an unsafe request from another site is refused; signing out clears the session", async () => {
    expect((await call("POST", "/api/v1/annotations", { body: { date: "2026-12-01", title: "x" }, headers: { origin: "https://evil.example" } })).status).toBe(403);
    const out = await call("POST", "/auth/sign-out");
    expect(out.status).toBe(204);
    expect(out.headers.getSetCookie().some((line) => line.startsWith(`${sessionCookie}=;`))).toBe(true);
  });
});

describe("INSIGHTS-API-003 the dashboard", () => {
  test("matches its schema; no count from 1 to 4 is in the payload, and no row of a shown total hides a single count", async () => {
    // A row whose cells add up to a total that is shown: one hidden cell alone would be the total minus the rest.
    const singleHidden = (row: unknown[]) => row.filter((value) => value === "<5" || value === "hidden").length === 1
      && row.some((value) => typeof value === "number" && value > 0);
    for (const range of ["7d", "30d", "90d"]) {
      const { status, json } = await call("GET", `/api/v1/dashboard?range=${range}`);
      expect(status).toBe(200);
      expect(dashboardSchema.safeParse(json).success).toBe(true);
      const leaked = counts({ kpis: json.kpis, funnel: json.funnel, sources: json.sources, deliveries: json.deliveries, installs: json.installs, posts: json.posts, impacts: json.impacts })
        .filter(([path, value]) => value > 0 && value < 5 && !/(perHundred|percent|delta|\.days)$/.test(path) && Number.isInteger(value));
      expect(leaked).toEqual([]);
      const rows = [
        json.sources.buckets.filter((bucket: { counted: boolean }) => bucket.counted).map((bucket: { value: unknown }) => bucket.value),
        ...json.sources.days.map((day: { values: Record<string, unknown> }) => Object.values(day.values)),
        ...json.installs.days.map((day: { byVersion: Record<string, unknown> }) => Object.values(day.byVersion)),
        ...["pageviews", "downloadClicks", "filesDelivered", "installs"].map((id) => json.kpis[id].days.map((day: { value: unknown }) => day.value)),
      ];
      expect(rows.filter(singleHidden)).toEqual([]);
      // The fixture has small days, so the rule is exercised, not just passed.
      if (range === "90d") expect(rows.flat()).toContain("<5");
    }
  });

  test("this week against last week: whole days of each source, the website one US Pacific day behind", async () => {
    const time = fixtureTimeline(now);
    const { json } = await call("GET", "/api/v1/dashboard?range=7d");
    expect(json.range).toMatchObject({ from: time.day(-6), to: time.yesterday, days: 7 });
    expect(json.website).toMatchObject({ status: "ok", dayBasis: "US Pacific", lagDays: 1, window: { from: time.day(-7), to: time.day(-1) } });
    // The counter switched to US Pacific days 5 days before yesterday: this week's first two days are UTC days.
    expect(json.counter).toMatchObject({ status: "ok", dayBasis: "UTC, then US Pacific", pacificSince: time.day(-5), lagDays: 0, window: { from: time.day(-6), to: time.yesterday } });
    expect(json.website).toMatchObject({ pacificSince: null });
    const pageviews = state.days.filter((row) => row.date >= time.day(-7) && row.date <= time.day(-1)).reduce((sum, row) => sum + row.pageviews, 0);
    const before = state.days.filter((row) => row.date >= time.day(-14) && row.date <= time.day(-8)).reduce((sum, row) => sum + row.pageviews, 0);
    expect(json.kpis.pageviews).toMatchObject({ value: pageviews, previous: before, change: { delta: pageviews - before } });
    expect(json.kpis.uniqueDownloads).toMatchObject({ value: null, missing: expect.stringContaining("Not counted yet") });
    expect(json.kpis.installs.value).toBeGreaterThan(20);
  });

  test("downloads by source add up to the downloads, direct and referring sites included", async () => {
    const { json } = await call("GET", "/api/v1/dashboard?range=30d");
    const buckets = Object.fromEntries(json.sources.buckets.map((bucket: { id: string }) => [bucket.id, bucket]));
    expect(buckets.direct.counted).toBe(true);
    expect(typeof buckets.direct.value).toBe("number");
    expect(buckets.search.value).toBeGreaterThan(0);
    // The shown sources add up to the clicks, or fall short by the hidden ones, of which there are two or more.
    const values: unknown[] = json.sources.buckets.map((bucket: { value: unknown }) => bucket.value);
    const shownSum = values.reduce<number>((total, value) => total + (typeof value === "number" ? value : 0), 0);
    const hidden = values.filter((value) => typeof value === "string").length;
    if (hidden) expect({ hidden: hidden >= 2, short: shownSum < json.kpis.downloadClicks.value }).toEqual({ hidden: true, short: true });
    else expect(shownSum).toBe(json.kpis.downloadClicks.value);
    const week = (await call("GET", "/api/v1/dashboard?range=7d")).json;
    expect(week.sources.buckets.reduce((total: number, bucket: { value: unknown }) => total + (typeof bucket.value === "number" ? bucket.value : 0), 0)).toBe(week.kpis.downloadClicks.value);
    expect(json.sources.campaigns.some((row: { source: string; medium: string }) => row.source === "google.com" && row.medium === "")).toBe(true);
    expect(buckets.producthunt.value).toBeGreaterThan(0);
    expect(json.sources.campaigns[0]).toMatchObject({ source: "producthunt", campaign: "launch", link: "Product Hunt launch page" });
  });

  test("versions and update speed per release; annotations on the axis", async () => {
    const time = fixtureTimeline(now);
    const { json } = await call("GET", "/api/v1/dashboard?range=30d");
    const alpha14 = json.versions.releases.find((release: { version: string }) => release.version === "0.1.0-alpha.14");
    expect(alpha14).toMatchObject({ date: time.releases[2]!.date, to50: { status: "reached" } });
    expect(alpha14.to50.days).toBeGreaterThanOrEqual(2);
    expect(json.installs.versions).toContain("0.1.0-alpha.14");
    expect(json.installs.versions.at(-1)).toBe("other");
    // Newest first, as in every chart and table.
    expect(json.installs.versions.slice(0, 3)).toEqual(["0.1.0-alpha.14", "0.1.0-alpha.13", "0.1.0-alpha.12"]);
    expect(json.annotations.map((row: { title: string }) => row.title)).toContain("Product Hunt launch");
  });

  test("updates per day: ZIPs and deltas by the release they update to, DMGs apart", async () => {
    const time = fixtureTimeline(now);
    const { json } = await call("GET", "/api/v1/dashboard?range=30d");
    const answer = await fakeCounter(now).request(`/v1/totals?from=${time.day(-29)}&to=${time.yesterday}`, { headers: { authorization: "Bearer counter-token" } });
    const { totals } = await answer.json() as { totals: Array<{ kind: string; count: number }> };
    const sum = (kinds: string[]) => totals.filter((row) => kinds.includes(row.kind)).reduce((total, row) => total + row.count, 0);
    // Every ZIP and delta, and no DMG: a disk image is a new install or a reinstall, not an update.
    expect(sum(["delta"])).toBeGreaterThan(0);
    expect(json.kpis.updates).toMatchObject({ value: sum(["zip", "delta"]), window: { from: time.day(-29), to: time.yesterday } });
    expect(json.kpis.filesDelivered.value).toBe(sum(["dmg"]));
    // Newest first, then other (a build outside the catalog and a name the counter could not read).
    expect(json.updates.versions).toEqual(["0.1.0-alpha.14", "0.1.0-alpha.13", "other"]);
    // Each day's versions add up to its total, or fall short by two or more hidden ones.
    // A day whose total is hidden or <5 shows no version as a number above 0: they would add the total back up.
    for (const block of [json.updates, json.installs] as Array<{ days: Array<{ total: unknown; byVersion: Record<string, unknown> }> }>) {
      for (const day of block.days.filter((item) => typeof item.total === "string")) {
        expect(Object.values(day.byVersion).filter((value) => typeof value === "number" && value > 0)).toEqual([]);
      }
    }
    // The day before yesterday 3 updates, yesterday 40, all to one release: yesterday's 40 is hidden to protect the 3, and so is its one version.
    const time2 = fixtureTimeline(now);
    const single = createApp({
      config,
      sources: {
        cms: httpCmsClient(config.cms.url, config.cms.tokens, ((url: URL, init?: RequestInit) => fakeCms(fakeCmsState(now)).request(url.toString(), init)) as typeof fetch),
        counter: { daily: async () => ({ countingSince: time2.day(-1), pacificSince: null, days: [
          { day: time2.day(-1), kind: "delta" as const, version: "23-21", count: 3 },
          { day: time2.yesterday, kind: "delta" as const, version: "23-21", count: 40 },
        ] }) },
        releases: time2.releases,
      },
      signIn: async () => ({ id: 1, login: "owner" }),
    });
    const small = await (await single.request(`${origin}/api/v1/dashboard?range=7d`, { headers: { cookie: cookie() } })).json() as { kpis: { updates: { value: unknown } }; updates: { days: Array<{ date: string; total: unknown; byVersion: Record<string, unknown> }> } };
    expect(small.kpis.updates.value).toBe(43);
    expect(small.updates.days.slice(-2).map((day) => [day.total, day.byVersion["0.1.0-alpha.14"]])).toEqual([["<5", "<5"], ["hidden", "hidden"]]);
    for (const day of json.updates.days as Array<{ total: unknown; byVersion: Record<string, unknown>; hidden: number }>) {
      if (typeof day.total !== "number") continue;
      const values = Object.values(day.byVersion);
      const shownSum = values.reduce<number>((total, value) => total + (typeof value === "number" ? value : 0), 0);
      const hidden = values.filter((value) => typeof value === "string").length;
      if (hidden) expect({ hidden: hidden >= 2, adds: shownSum + day.hidden }).toEqual({ hidden: true, adds: day.total });
      else expect(shownSum).toBe(day.total);
    }
  });

  test("a fresh install: the last 30 days start before counting began, and every number covers its counted days, uncompared", async () => {
    build(true, freshStart);
    const time = fixtureTimeline(now, freshStart);
    const { status, json } = await call("GET", "/api/v1/dashboard?range=30d");
    expect(status).toBe(200);
    expect(dashboardSchema.safeParse(json).success).toBe(true);
    const period = { from: time.day(-29), to: time.yesterday };
    const website = { from: time.day(-27), to: time.yesterday };
    const counter = { from: time.yesterday, to: time.yesterday };
    const reason = "No comparison: the previous period was before counting started.";
    expect(json.website).toMatchObject({ status: "ok", window: website, period, previousWindow: null, noComparison: reason });
    expect(json.counter).toMatchObject({ status: "ok", window: counter, period, previousWindow: null, noComparison: reason });
    const sum = (key: "pageviews" | "downloads") => state.days.reduce((total, row) => total + row[key], 0);
    expect(json.kpis.pageviews).toMatchObject({ value: sum("pageviews"), previous: null, change: null, window: website, period, missing: null, noComparison: reason });
    expect(json.kpis.downloadClicks).toMatchObject({ value: sum("downloads"), window: website, noComparison: reason });
    expect(json.kpis.filesDelivered).toMatchObject({ window: counter, noComparison: reason });
    expect(typeof json.kpis.filesDelivered.value).toBe("number");
    expect(json.kpis.installs).toMatchObject({ window: counter, noComparison: reason });
    // Days before counting began stay unknown in the charts.
    expect(json.kpis.pageviews.days.slice(0, 2).map((day: { value: unknown }) => day.value)).toEqual([null, null]);
    // The sources add up to the clicks over the same counted days; no change per source.
    const shownSources = json.sources.buckets.reduce((total: number, bucket: { value: unknown }) => total + (typeof bucket.value === "number" ? bucket.value : 0), 0);
    expect(shownSources).toBeLessThanOrEqual(json.kpis.downloadClicks.value);
    expect(json.sources.buckets.every((bucket: { change: unknown; previous: unknown }) => bucket.change === null && bucket.previous === null)).toBe(true);
    expect(json.sources.campaigns.every((row: { change: unknown; previous: unknown }) => row.change === null && row.previous === null)).toBe(true);
    // This counter names no day basis, so its days are UTC days: no rate from clicks (US Pacific days) to files.
    expect(json.counter).toMatchObject({ dayBasis: "UTC", pacificSince: null });
    const files = json.funnel.find((step: { id: string }) => step.id === "filesDelivered");
    expect(files).toMatchObject({ source: "counter", window: counter, dayBasis: "UTC", fromPrevious: { perHundred: null, window: null, missing: "No rate: different day boundaries (US Pacific and UTC)" } });
    expect(json.funnel.find((step: { id: string }) => step.id === "downloadClicks")).toMatchObject({ source: "website", window: website, dayBasis: "US Pacific" });
    // Download clicks are never beside a UTC day's files and installs.
    expect(json.deliveries.length).toBe(30);
    expect(json.deliveries.every((day: { dayBasis: string; clicks: unknown }) => day.dayBasis === "UTC" && day.clicks === null)).toBe(true);
    expect(json.kpis.downloadClicks.value).toBeGreaterThanOrEqual(20);
    expect(json.posts.window).toEqual(website);
  });

  test("across the counter's switch: clicks to files and the shared axis cover only its US Pacific days", async () => {
    const time = fixtureTimeline(now);
    const { json } = await call("GET", "/api/v1/dashboard?range=7d");
    const files = json.funnel.find((step: { id: string }) => step.id === "filesDelivered");
    // Clicks are counted to the day before yesterday, files to yesterday; the counter's US Pacific days from day -5.
    const both = { from: time.day(-5), to: time.day(-1) };
    const clicks = state.days.filter((row) => row.date >= both.from && row.date <= both.to).reduce((sum, row) => sum + row.downloads, 0);
    const answer = await fakeCounter(now).request(`/v1/totals?from=${both.from}&to=${both.to}`, { headers: { authorization: "Bearer counter-token" } });
    const { totals } = await answer.json() as { totals: Array<{ kind: string; count: number }> };
    const dmg = totals.filter((row) => row.kind === "dmg").reduce((sum, row) => sum + row.count, 0);
    expect(files).toMatchObject({ dayBasis: "UTC, then US Pacific", fromPrevious: { window: both, perHundred: Math.round((dmg / clicks) * 1000) / 10, missing: null } });
    // Clicks join files and installs on the counter's US Pacific days only, where the website counted them.
    const deliveries = json.deliveries as Array<{ date: string; dayBasis: string; clicks: unknown }>;
    expect(deliveries.map((day) => day.dayBasis)).toEqual(["UTC", "US Pacific", "US Pacific", "US Pacific", "US Pacific", "US Pacific", "US Pacific"]);
    expect(deliveries.map((day) => typeof day.clicks)).toEqual(["object", "number", "number", "number", "number", "number", "object"]);
    for (const day of deliveries.filter((item) => typeof item.clicks === "number")) {
      expect(day.clicks).toBe(json.kpis.downloadClicks.days.find((item: { date: string }) => item.date === day.date).value);
    }
  });

  test("once every counter day is a US Pacific day, the funnel's clicks to files is a rate over the days both counted", async () => {
    build(true, allPacific);
    const time = fixtureTimeline(now, allPacific);
    const { json } = await call("GET", "/api/v1/dashboard?range=30d");
    expect(json.counter).toMatchObject({ dayBasis: "US Pacific", pacificSince: time.day(-200) });
    const files = json.funnel.find((step: { id: string }) => step.id === "filesDelivered");
    expect(files).toMatchObject({ dayBasis: "US Pacific", fromPrevious: { window: { from: time.day(-29), to: time.day(-1) }, missing: null } });
    expect(typeof files.fromPrevious.perHundred).toBe("number");
    expect(json.deliveries.every((day: { dayBasis: string }) => day.dayBasis === "US Pacific")).toBe(true);
  });

  test("a counter that names another time zone, or half a basis, is refused rather than mislabelled", async () => {
    for (const basis of [{ time_zone: "UTC", pacific_days_since: "2026-12-23" }, { time_zone: "America/Los_Angeles" }, { pacific_days_since: "2026-12-23" }]) {
      const client = httpCounterClient("http://counter.test", "counter-token", (async () => Response.json({ from: "2026-12-20", to: "2026-12-26", partial_day: null, ...basis, totals: [] })) as unknown as typeof fetch);
      expect(client.daily("2026-12-20", "2026-12-26")).rejects.toBeInstanceOf(CounterError);
    }
  });

  test("without the counter: its blocks say no data yet, the website's still show", async () => {
    build(false);
    const { json } = await call("GET", "/api/v1/dashboard?range=7d");
    expect(json.counter).toMatchObject({ status: "not_configured", dayBasis: "US Pacific", pacificSince: null, message: "No data yet: counting starts when the update counter is live." });
    expect(json.kpis.installs).toMatchObject({ value: null, missing: "No data yet: counting starts when the update counter is live." });
    expect(json.kpis.filesDelivered.value).toBeNull();
    expect(json.kpis.updates).toMatchObject({ value: null, missing: "No data yet: counting starts when the update counter is live." });
    expect(json.updates.days).toEqual([]);
    expect(json.versions.releases.every((release: { to50: { status: string } }) => release.to50.status === "no_data")).toBe(true);
    expect(typeof json.kpis.pageviews.value).toBe("number");
  });

  test("a custom range is complete days only, at most a year", async () => {
    const time = fixtureTimeline(now);
    expect((await call("GET", `/api/v1/dashboard?range=custom&from=${time.day(-20)}&to=${time.day(-10)}`)).json.range).toMatchObject({ days: 11 });
    expect((await call("GET", `/api/v1/dashboard?range=custom&from=${time.day(-2)}&to=${time.day(1)}`)).status).toBe(400);
    expect((await call("GET", `/api/v1/dashboard?range=custom&from=${time.day(-2)}&to=${time.day(-3)}`)).status).toBe(400);
    expect((await call("GET", "/api/v1/dashboard?range=custom&from=2026-01-01")).status).toBe(400);
    expect((await call("GET", "/api/v1/dashboard?range=12d")).status).toBe(400);
  });
});

describe("INSIGHTS-API-004 links and annotations, through narrow tokens", () => {
  test("lists links with their short links and numbers; archived only when asked", async () => {
    const { json } = await call("GET", "/api/v1/links?range=30d");
    expect(json.links.map((link: { name: string }) => link.name)).toEqual(["Product Hunt launch page", "r/macapps launch post", "December newsletter", "Intro email to a reviewer"]);
    for (const link of json.links) expect(linkSchema.safeParse(link).success).toBe(true);
    expect(json.links[0]).toMatchObject({ shortUrl: "https://go.clemii.com/ph", url: "https://clemii.com/?utm_source=producthunt&utm_medium=social&utm_campaign=launch" });
    // An email link reaches one reader at a time: its small numbers are hidden; a public placement's are exact.
    expect(json.links[3]).toMatchObject({ sharedOn: "email", clicks: "<5", downloads: 0 });
    const week = (await call("GET", "/api/v1/links?range=7d")).json.links;
    expect(week.find((link: { sharedOn: string }) => link.sharedOn === "reddit")).toMatchObject({ clicks: 4, downloads: 0 });
    expect((await call("GET", "/api/v1/links?range=30d&archived=true")).json.links).toHaveLength(5);
  });

  test("makes a link with the shared rules first, passes the CMS's refusals on, and writes only with the links token", async () => {
    const missingWho = await call("POST", "/api/v1/links", { body: { name: "Anna's video", path: "/", sharedOn: "creator", campaign: "launch" } });
    expect(missingWho).toMatchObject({ status: 422, json: { error: { code: "invalid_link", problems: [expect.stringMatching(/^who: /)] } } });
    expect((await call("POST", "/api/v1/links", { body: { name: "x", path: "/", sharedOn: "reddit", campaign: "Launch 2026" } })).status).toBe(400);
    expect(state.writes).toEqual([]);
    const made = await call("POST", "/api/v1/links", { body: { name: "Anna's video", path: "/", sharedOn: "creator", who: "creator-anna", campaign: "launch", shortCode: "anna" } });
    expect(made).toMatchObject({ status: 201, json: { shortUrl: "https://go.clemii.com/anna", source: "creator-anna", clicks: 4, downloads: 0 } });
    const taken = await call("POST", "/api/v1/links", { body: { name: "Again", path: "/blog/x", sharedOn: "x", campaign: "launch", shortCode: "yt-demo" } });
    expect(taken).toMatchObject({ status: 409, json: { error: { code: "short_code_taken" } } });
    const archived = await call("DELETE", `/api/v1/links/${made.json.id}`);
    expect(archived.json.archivedAt).not.toBeNull();
    const shortened = await call("POST", "/api/v1/links/1b7e2f30-0000-4000-8000-000000000003/short-code", { body: {} });
    expect(shortened.json.shortCode).toBeTruthy();
    expect(state.writes.map((write) => write.token)).toEqual(["links", "links", "links", "links"]);
  });

  test("adds, edits and deletes annotations with the annotations token only", async () => {
    const added = await call("POST", "/api/v1/annotations", { body: { date: "2026-12-20", title: " Newsletter sent " } });
    expect(added).toMatchObject({ status: 201, json: { date: "2026-12-20", title: "Newsletter sent" } });
    expect((await call("PATCH", `/api/v1/annotations/${added.json.id}`, { body: { title: "December newsletter sent" } })).json.title).toBe("December newsletter sent");
    expect((await call("DELETE", `/api/v1/annotations/${added.json.id}`)).status).toBe(204);
    expect((await call("DELETE", `/api/v1/annotations/${added.json.id}`)).status).toBe(404);
    expect((await call("POST", "/api/v1/annotations", { body: { date: "2026-12-20", title: "" } })).status).toBe(400);
    expect(state.writes.map((write) => write.token)).toEqual(["annotations", "annotations", "annotations", "annotations"]);
  });
});

describe("INSIGHTS-API-005 configuration", () => {
  test("refuses a weak session secret, odd ids, a half-configured counter and one token for every scope", () => {
    expect(() => loadConfig({ ...testEnvironment, INSIGHTS_SESSION_SECRET: "short" })).toThrow("INSIGHTS_SESSION_SECRET");
    expect(() => loadConfig({ ...testEnvironment, INSIGHTS_ADMIN_GITHUB_IDS: "clemens" })).toThrow("INSIGHTS_ADMIN_GITHUB_IDS");
    expect(() => loadConfig({ ...testEnvironment, INSIGHTS_COUNTER_URL: "https://counter.test" })).toThrow("together");
    expect(() => loadConfig({ ...testEnvironment, INSIGHTS_CMS_LINKS_TOKEN: "read-token" })).toThrow("three different tokens");
    expect(() => loadConfig({ ...testEnvironment, NODE_ENV: "production" })).toThrow("INSIGHTS_CMS_URL must be an https:// URL");
    expect(loadConfig(testEnvironment).counter).toBeNull();
  });
});

describe("INSIGHTS-API-006 least privilege, checked at start", () => {
  const cms = (scopes: Record<string, string[]>) => {
    const fake = new Hono();
    fake.get("/v1/me", (context) => {
      const token = context.req.header("authorization")?.replace("Bearer ", "") ?? "";
      return scopes[token] ? context.json({ actor: `token:${token}`, scopes: scopes[token], expiresAt: null }) : context.json({ error: { code: "unauthorized", message: "x" } }, 401);
    });
    return ((url: URL, init?: RequestInit) => fake.request(url.toString(), init)) as typeof fetch;
  };
  const tokens = { read: "r", links: "l", annotations: "a" };

  test("each token with exactly its scope passes", async () => {
    expect(await tokenProblems("http://cms.test", tokens, cms({ r: ["analytics:read"], l: ["links:write"], a: ["annotations:write"] }))).toEqual([]);
  });

  test("a post-writing, wider or unknown token is named by its variable, never its value, and keeps Insights not ready", async () => {
    const problems = await tokenProblems("http://cms.test", tokens, cms({ r: ["posts:read", "posts:write"], l: ["links:write", "analytics:read"] }));
    expect(problems).toEqual([
      "INSIGHTS_CMS_READ_TOKEN: needs exactly the analytics:read scope, has posts:read, posts:write",
      "INSIGHTS_CMS_LINKS_TOKEN: needs exactly the links:write scope, has analytics:read, links:write",
      "INSIGHTS_CMS_ANNOTATIONS_TOKEN: the CMS does not know this token, or it expired or was revoked",
    ]);
    const notReady = createApp({ config, sources: { cms: httpCmsClient(config.cms.url, config.cms.tokens), counter: null, releases: [] }, signIn: async () => ({ id: 1, login: "owner" }), isConfigured: () => false });
    expect((await notReady.request(`${origin}/health/ready`)).status).toBe(503);
    expect((await notReady.request(`${origin}/health/live`)).status).toBe(200);
  });
});
