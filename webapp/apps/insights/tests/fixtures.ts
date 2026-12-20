// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A fake CMS and a fake update counter that answer their real contracts
// (apps/cms/openapi/hush-cms.json, server/counter.ts) with made-up daily
// totals around a launch, relative to today, so every range has numbers.
// Used by the API tests and the browser journeys; nothing here is real data.
import { Hono } from "hono";
import { checkLink, linkQuery, newLinkFields } from "@clemii/links";
import { addDays, daysBetween, lastCompleteDay, timeZone, type Day } from "../server/days";
import type { Release } from "../server/kpis";

/** A deterministic wobble, so the fixture looks like traffic but never changes between runs. */
const wobble = (seed: number) => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * The launch, 4 days before yesterday: on 18 December 2026 that is 13 December,
 * the day the CMS seeds as the Product Hunt launch (migration 0027).
 */
const launchOffset = -4;

/**
 * Which days each source has counted, as offsets from yesterday. The default
 * has every range's days; `freshStart` is a new install as production first
 * ran it: the website counted from 27 days before yesterday (no lag), the
 * update counter only yesterday, so the last 30 days start before both.
 *
 * `pacificFrom` is the update counter's first US Pacific day (its days before
 * are UTC days), relative to yesterday like the rest, so the fixture means the
 * same whenever it runs; null is a counter that names no basis (every day UTC,
 * as before its switch). The default switches inside the last 7 days.
 */
export type FixtureCoverage = {
  websiteFrom: number; websiteTo: number; countingFrom: number; pacificFrom: number | null;
  /** Installs as production first counted them: two days, the first 1 to 4 (so "<5"), the second hidden beside it. */
  sparseInstalls?: boolean;
};
export const fullCoverage: FixtureCoverage = { websiteFrom: -120, websiteTo: -1, countingFrom: -40, pacificFrom: -5 };
export const freshStart: FixtureCoverage = { websiteFrom: -27, websiteTo: 0, countingFrom: 0, pacificFrom: null };
/**
 * The update counter's first two days, in the shape production showed them on 20 December 2026: UTC days (its switch
 * is today), a made-up 3 Macs the first day and 23 the second (the real counts stay hidden), so the days read "<5" and "hidden" and the average 13.
 */
export const sparseStart: FixtureCoverage = { websiteFrom: -28, websiteTo: 0, countingFrom: -1, pacificFrom: 1, sparseInstalls: true };
/** Every counter day a US Pacific day, as once the switch is behind every range. */
export const allPacific: FixtureCoverage = { ...fullCoverage, pacificFrom: -200 };

export function fixtureTimeline(now: Date, coverage: FixtureCoverage = fullCoverage) {
  const yesterday = lastCompleteDay(now);
  const day = (offset: number) => addDays(yesterday, offset);
  return {
    yesterday,
    /** The launch: the spike in every chart. */
    launch: day(launchOffset),
    websiteFrom: day(coverage.websiteFrom),
    /** The CMS imports a day after it ends: by default one day behind yesterday. */
    websiteTo: day(coverage.websiteTo),
    countingSince: day(coverage.countingFrom),
    pacificSince: coverage.pacificFrom === null ? null : day(coverage.pacificFrom),
    releases: [
      { version: "0.1.0-alpha.12", build: 20, date: day(-60) },
      { version: "0.1.0-alpha.13", build: 21, date: day(-26) },
      { version: "0.1.0-alpha.14", build: 23, date: day(-9) },
    ] satisfies Release[],
    day,
  };
}

export type FakeCmsState = ReturnType<typeof fakeCmsState>;

export function fakeCmsState(now: Date, coverage: FixtureCoverage = fullCoverage) {
  const time = fixtureTimeline(now, coverage);
  const days: Array<{ date: Day; pageviews: number; downloads: number }> = [];
  const pageTypes: Array<{ date: Day; pageType: "home" | "post" | "release" | "other"; pageviews: number; downloads: number }> = [];
  const tagged: Array<{ date: Day; pageType: "home" | "post" | "release" | "other"; channel: string; source: string; medium: string; campaign: string; content: string; downloads: number }> = [];
  for (let offset = coverage.websiteFrom; offset <= coverage.websiteTo; offset++) {
    const date = time.day(offset);
    const sinceLaunch = offset - launchOffset;
    const boost = sinceLaunch === 0 ? 14 : sinceLaunch > 0 ? 1 + 3 / (sinceLaunch + 0.5) : 1;
    const pageviews = Math.round((140 + offset * 0.5 + 60 * wobble(offset)) * boost);
    const downloads = Math.max(0, Math.round(pageviews * (0.045 + 0.03 * wobble(offset + 7))));
    days.push({ date, pageviews, downloads });
    const onPosts = Math.round(downloads * 0.3);
    pageTypes.push({ date, pageType: "post", pageviews: Math.round(pageviews * 0.35), downloads: onPosts });
    pageTypes.push({ date, pageType: "home", pageviews: pageviews - Math.round(pageviews * 0.35), downloads: downloads - onPosts });
    if (sinceLaunch >= 0 && sinceLaunch <= 3) {
      tagged.push({ date, pageType: "home", channel: "organicSocial", source: "producthunt", medium: "social", campaign: "launch", content: "", downloads: Math.round((downloads - onPosts) * 0.6) });
    }
    // From the day downloads carry their page's source (via): direct and search, untagged, on the home page.
    if (offset >= -10) {
      const home = downloads - onPosts;
      tagged.push({ date, pageType: "home", channel: "direct", source: "", medium: "", campaign: "", content: "", downloads: Math.round(home * 0.2) });
      tagged.push({ date, pageType: "home", channel: "organicSearch", source: "google.com", medium: "", campaign: "", content: "", downloads: Math.round(home * 0.1) });
    }
    if (offset % 9 === 0) tagged.push({ date, pageType: "post", channel: "organicSocial", source: "reddit", medium: "social", campaign: "launch", content: "", downloads: Math.min(onPosts, 6) });
    if (offset % 14 === 0) tagged.push({ date, pageType: "home", channel: "email", source: "newsletter", medium: "email", campaign: "december", content: "", downloads: 3 });
  }
  const created = (offset: number) => `${time.day(offset)}T09:30:00.000Z`;
  return {
    time,
    coverage: { from: time.websiteFrom, to: time.websiteTo, importedAt: `${addDays(time.websiteTo, 1)}T09:00:00.000Z` },
    days, pageTypes, tagged,
    posts: [
      { postId: "6a1f0c62-1f53-4b0e-9e19-0b2f3c4d5e01", title: "How to dictate on a Mac without the cloud", status: "published", share: 0.5 },
      { postId: "6a1f0c62-1f53-4b0e-9e19-0b2f3c4d5e02", title: "Whisper vs Parakeet on Apple silicon", status: "published", share: 0.3 },
      { postId: "6a1f0c62-1f53-4b0e-9e19-0b2f3c4d5e03", title: "Dictation not working on Mac: 9 fixes", status: "published", share: 0.2 },
    ],
    links: [
      { id: "1b7e2f30-0000-4000-8000-000000000001", name: "Product Hunt launch page", path: "/", sharedOn: "producthunt", source: "producthunt", medium: "social", campaign: "launch", content: "", shortCode: "ph", createdAt: created(-12), createdBy: "github:owner", archivedAt: null as string | null },
      { id: "1b7e2f30-0000-4000-8000-000000000002", name: "r/macapps launch post", path: "/blog/dictate-on-mac", sharedOn: "reddit", source: "reddit", medium: "social", campaign: "launch", content: "", shortCode: "r-macapps", createdAt: created(-30), createdBy: "token:hush-seo", archivedAt: null as string | null },
      { id: "1b7e2f30-0000-4000-8000-000000000003", name: "December newsletter", path: "/", sharedOn: "newsletter", source: "newsletter", medium: "email", campaign: "december", content: "", shortCode: null as string | null, createdAt: created(-50), createdBy: "github:owner", archivedAt: null as string | null },
      { id: "1b7e2f30-0000-4000-8000-000000000005", name: "Intro email to a reviewer", path: "/", sharedOn: "email", source: "email", medium: "email", campaign: "reviews", content: "", shortCode: "rev-1", createdAt: created(-70), createdBy: "github:owner", archivedAt: null as string | null },
      { id: "1b7e2f30-0000-4000-8000-000000000004", name: "Old YouTube description", path: "/", sharedOn: "youtube", source: "youtube", medium: "social", campaign: "demo", content: "description", shortCode: "yt-demo", createdAt: created(-90), createdBy: "github:owner", archivedAt: created(-20) as string | null },
    ],
    annotations: [
      { id: "8c3d4e50-0000-4000-8000-000000000001", date: time.launch, title: "Product Hunt launch", createdBy: "migration", createdAt: created(-30), updatedAt: created(-30) },
      { id: "8c3d4e50-0000-4000-8000-000000000002", date: time.releases[2]!.date, title: "Alpha 14 released", createdBy: "token:insights", createdAt: created(-9), updatedAt: created(-9) },
    ],
    /** Short codes ever given, so a code is never reused even after archiving. */
    codes: new Set(["ph", "r-macapps", "yt-demo", "rev-1"]),
    writes: [] as Array<{ token: string; method: string; path: string }>,
  };
}

const within = (date: Day, from: Day, to: Day) => date >= from && date <= to;

/** The CMS's API as far as Insights uses it, with its tokens' scopes: read, links, annotations. */
export function fakeCms(state: FakeCmsState, tokens = { read: "read-token", links: "links-token", annotations: "annotations-token" }) {
  const app = new Hono();
  const scopeOf = (header: string | undefined) => {
    const token = /^Bearer (\S+)$/.exec(header ?? "")?.[1];
    return token === tokens.read ? "read" : token === tokens.links ? "links" : token === tokens.annotations ? "annotations" : undefined;
  };
  const guard = (scope: "read" | "links" | "annotations") => async (context: Parameters<Parameters<typeof app.use>[1]>[0], next: () => Promise<void>) => {
    const has = scopeOf(context.req.header("authorization"));
    if (!has) return context.json({ error: { code: "unauthorized", message: "The token is unknown." } }, 401);
    if (has !== scope) return context.json({ error: { code: "forbidden", message: "The token lacks the scope." } }, 403);
    if (scope !== "read") state.writes.push({ token: has, method: context.req.method, path: context.req.path });
    await next();
  };
  const window = (since: string | undefined, until: string | undefined) => {
    const to = until && until < state.coverage.to ? until : state.coverage.to;
    const from = since && since > state.coverage.from ? since : state.coverage.from;
    return from <= to ? { from, to } : null;
  };
  const presentLink = (link: FakeCmsState["links"][number], range: { from: Day; to: Day } | null) => {
    const downloads = range ? state.tagged.filter((row) => within(row.date, range.from, range.to) && row.source === link.source && row.campaign === link.campaign && row.content === link.content)
      .reduce((sum, row) => sum + row.downloads, 0) : 0;
    return {
      ...link, postId: null, query: linkQuery(link), url: `https://clemii.com${link.path}${linkQuery(link)}`,
      shortUrl: link.shortCode ? `https://go.clemii.com/${link.shortCode}` : null,
      pageviews: downloads * 9 + (link.sharedOn === "email" ? 1 : 4), downloads,
    };
  };

  // Who a token is (the CMS's GET /v1/me): each of Insights' tokens has exactly its scope.
  app.get("/v1/me", (context) => {
    const scope = scopeOf(context.req.header("authorization"));
    const scopes = { read: ["analytics:read"], links: ["links:write"], annotations: ["annotations:write"] };
    return scope ? context.json({ actor: `token:insights-${scope}`, scopes: scopes[scope], expiresAt: null }) : context.json({ error: { code: "unauthorized", message: "The token is unknown." } }, 401);
  });
  app.get("/v1/analytics/daily", guard("read"), (context) => {
    const from = context.req.query("from")!;
    const to = context.req.query("to")!;
    const pick = <T extends { date: Day }>(rows: T[]) => rows.filter((row) => within(row.date, from, to));
    return context.json({ from, to, coverage: state.coverage, days: pick(state.days), pageTypes: pick(state.pageTypes), attributedDownloads: pick(state.tagged).filter((row) => row.downloads > 0) });
  });
  app.get("/v1/blog", guard("read"), (context) => {
    const range = window(context.req.query("since"), context.req.query("until"));
    if (!range) return context.json({ from: null, to: null, trafficCounted: false, posts: [] });
    const days = state.days.filter((row) => within(row.date, range.from, range.to));
    const views = days.reduce((sum, row) => sum + row.pageviews, 0) * 0.35;
    const downloads = state.pageTypes.filter((row) => row.pageType === "post" && within(row.date, range.from, range.to)).reduce((sum, row) => sum + row.downloads, 0);
    return context.json({
      from: range.from, to: range.to, trafficCounted: true,
      posts: state.posts.map(({ share, ...post }) => ({ ...post, impressions: 0, clicks: 0, pageviews: Math.round(views * share), downloads: Math.round(downloads * share) })),
    });
  });
  app.get("/v1/links", guard("read"), (context) => {
    const range = window(context.req.query("since"), context.req.query("until"));
    const archived = context.req.query("archived") === "true";
    const links = state.links.filter((link) => archived || !link.archivedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return context.json({ from: range?.from ?? null, to: range?.to ?? null, links: links.map((link) => presentLink(link, range)) });
  });
  app.post("/v1/links", guard("links"), async (context) => {
    const parsed = newLinkFields.safeParse(await context.req.json());
    if (!parsed.success) return context.json({ error: { code: "invalid_request", message: "The request does not match the API.", problems: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) } }, 400);
    const checked = checkLink(parsed.data);
    if (checked.problem) return context.json({ error: { code: "invalid_link", message: checked.problem.message } }, 422);
    const link = checked.link;
    if (state.links.some((row) => row.path === link.path && row.source === link.source && row.medium === link.medium && row.campaign === link.campaign && row.content === link.content)) {
      return context.json({ error: { code: "link_exists", message: "A link with these tags to this page exists already: share that one, or set a different content tag." } }, 409);
    }
    if (link.shortCode && state.codes.has(link.shortCode)) return context.json({ error: { code: "short_code_taken", message: "This short code is taken; short codes are never reused. Choose another." } }, 409);
    const shortCode = link.shortCode ?? `n${(state.codes.size + 100).toString(36)}x${state.codes.size}k`.slice(0, 6);
    state.codes.add(shortCode);
    const row = {
      id: crypto.randomUUID(), name: link.name, path: link.path, sharedOn: link.sharedOn, source: link.source, medium: link.medium,
      campaign: link.campaign, content: link.content, shortCode: shortCode as string | null, createdAt: new Date().toISOString(), createdBy: "token:insights-links", archivedAt: null as string | null,
    };
    state.links.push(row);
    return context.json(presentLink(row, null), 201);
  });
  app.post("/v1/links/:id/short-code", guard("links"), async (context) => {
    const link = state.links.find((row) => row.id === context.req.param("id"));
    if (!link) return context.json({ error: { code: "link_not_found", message: "No such link." } }, 404);
    if (link.shortCode) return context.json({ error: { code: "link_has_short_code", message: `This link has its short code already (${link.shortCode}); short codes never change.` } }, 409);
    const body = await context.req.json().catch(() => ({})) as { shortCode?: string };
    if (body.shortCode && state.codes.has(body.shortCode)) return context.json({ error: { code: "short_code_taken", message: "This short code is taken; short codes are never reused. Choose another." } }, 409);
    link.shortCode = body.shortCode ?? "dec26n";
    state.codes.add(link.shortCode);
    return context.json(presentLink(link, null));
  });
  app.delete("/v1/links/:id", guard("links"), (context) => {
    const link = state.links.find((row) => row.id === context.req.param("id") && !row.archivedAt);
    if (!link) return context.json({ error: { code: "link_not_found", message: "No such link, or it is archived already." } }, 404);
    link.archivedAt = new Date().toISOString();
    return context.json(presentLink(link, null));
  });
  app.get("/v1/annotations", guard("read"), (context) => context.json({ annotations: [...state.annotations].sort((a, b) => a.date.localeCompare(b.date)) }));
  app.post("/v1/annotations", guard("annotations"), async (context) => {
    const body = await context.req.json() as { date: Day; title: string };
    const row = { id: crypto.randomUUID(), date: body.date, title: body.title.trim(), createdBy: "token:insights-annotations", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    state.annotations.push(row);
    return context.json(row, 201);
  });
  app.patch("/v1/annotations/:id", guard("annotations"), async (context) => {
    const row = state.annotations.find((annotation) => annotation.id === context.req.param("id"));
    if (!row) return context.json({ error: { code: "annotation_not_found", message: "No such annotation." } }, 404);
    Object.assign(row, await context.req.json(), { updatedAt: new Date().toISOString() });
    return context.json(row);
  });
  app.delete("/v1/annotations/:id", guard("annotations"), (context) => {
    const index = state.annotations.findIndex((annotation) => annotation.id === context.req.param("id"));
    if (index < 0) return context.json({ error: { code: "annotation_not_found", message: "No such annotation." } }, 404);
    state.annotations.splice(index, 1);
    return context.body(null, 204);
  });
  return app;
}

/** The update counter's daily totals: installs grow and move to each release over a few days. */
export function fakeCounter(now: Date, token = "counter-token", coverage: FixtureCoverage = fullCoverage) {
  const time = fixtureTimeline(now, coverage);
  const rows: Array<{ day: Day; kind: string; version: string; count: number }> = [];
  for (let offset = coverage.countingFrom; offset <= 0; offset++) {
    const day = time.day(offset);
    const installs = Math.round(24 + (40 + offset) * 0.6 + (offset >= launchOffset ? (offset - launchOffset + 1) * 9 : 0) + 4 * wobble(offset));
    // The share on each release, rising over about a week after it ships.
    const adoption = (release: Release, at = offset) => {
      const age = at - daysBetween(time.yesterday, release.date);
      return age < 0 ? 0 : 1 / (1 + Math.exp(-(age - 3) * 0.9));
    };
    const on14 = adoption(time.releases[2]!);
    const on13 = adoption(time.releases[1]!) * (1 - on14);
    const counts = { "0.1.0-alpha.14": Math.round(installs * on14), "0.1.0-alpha.13": Math.round(installs * on13) };
    const rest = installs - counts["0.1.0-alpha.14"] - counts["0.1.0-alpha.13"];
    const sparse = offset === -1 ? { "0.1.0-alpha.9": 3 } : { "0.1.0-alpha.14": 2, "0.1.0-alpha.13": 3, "0.1.0-alpha.9": 18 };
    for (const [version, count] of Object.entries(coverage.sparseInstalls ? sparse : { ...counts, "0.1.0-alpha.12": Math.max(0, rest - 2), "0.1.0-alpha.9": Math.min(2, Math.max(0, rest)) })) {
      if (count > 0) rows.push({ day, kind: "appcast_check", version, count });
    }
    const dmg = Math.round((offset === launchOffset ? 120 : offset > launchOffset ? 22 : 7) + 4 * wobble(offset + 3));
    rows.push({ day, kind: "dmg", version: "0.1.0-alpha.14", count: dmg });
    // Update downloads as the counter names them: a ZIP by its file name, a delta by its build pair (to-from).
    // The Macs that move to a release that day, most by delta, some by the full ZIP, a few retries.
    for (const [index, release] of time.releases.entries()) {
      const moving = Math.max(0, Math.round(installs * (adoption(release) - adoption(release, offset - 1)) * 2));
      if (!moving) continue;
      const previous = time.releases[index - 1] ?? release;
      const deltas = Math.round(moving * 0.7);
      if (deltas) rows.push({ day, kind: "delta", version: `${release.build}-${previous.build}`, count: deltas });
      if (moving - deltas) rows.push({ day, kind: "zip", version: `${release.version}-build.${release.build}`, count: moving - deltas });
    }
    // A build the catalog does not hold and a name the counter could not read: both count as Other versions.
    if (offset % 5 === 0) rows.push({ day, kind: "delta", version: "22-21", count: 2 });
    if (offset % 7 === 0) rows.push({ day, kind: "zip", version: "other", count: 1 });
  }
  const app = new Hono();
  // The counter's read API (apps/updates-counter src/read-api.ts): at most 366 days, today marked as partial.
  app.get("/v1/totals", (context) => {
    if (context.req.header("authorization") !== `Bearer ${token}`) return context.json({ error: "unauthorized" }, 401);
    const from = context.req.query("from")!;
    const to = context.req.query("to")!;
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 > 366) return context.json({ error: "range_too_long" }, 400);
    const today = addDays(time.yesterday, 1);
    const basis = time.pacificSince === null ? {} : { time_zone: timeZone, pacific_days_since: time.pacificSince };
    return context.json({ from, to, partial_day: from <= today && today <= to ? today : null, ...basis, totals: rows.filter((row) => row.day >= from && row.day <= to) });
  });
  return app;
}
