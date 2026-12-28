// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// CMS-SITE journeys (docs/user-journeys/cms.md): the export the website builds
// from, the site revision and the deploy loop.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { parseArticle, renderArticle } from "@clemii/article";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { createToken, systemActor } from "../src/auth/tokens";
import type { SiteConfig } from "../src/config";
import { reportedPages, siteChanges, siteState } from "../src/db/schema";
import { publishDuePosts } from "../src/posts/service";
import { deployWindowMs, removalGraceMs, syncSite } from "../src/site/deploy";
import { maxSitemapBytes, parseSitemap, readSitemap } from "../src/site/sitemap";
import { LocalObjectStore } from "../src/storage/object-store";
import { createTestDatabase, serverUrl } from "./database";
import { credentials, ownerSession, validPost } from "./fixtures";
import { png } from "./media.test";

const site: SiteConfig = {
  url: "https://behu.sh",
  coolify: { url: "https://coolify.example", token: "deploy-only", websiteUuid: "website-uuid" },
  indexNowKey: "0123456789abcdef0123456789abcdef",
};

/** A stand-in for the live site, Coolify and IndexNow that records every call. */
function fakeInternet(initialRevision: number | null) {
  const state = {
    revision: initialRevision, indexNowStatus: 202, coolifyStatus: 200,
    /** The live sitemap: each page's path and date, or a whole answer of its own. */
    pages: { "/": null } as Record<string, string | null>, sitemap: undefined as (() => Response) | undefined, calls: [] as Array<{ url: string; body?: unknown; authorization?: string }>,
  };
  const fetcher = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    state.calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined, authorization: headers.get("authorization") ?? undefined });
    if (url === "https://behu.sh/blog/revision.txt") {
      return state.revision === null ? new Response("Not found", { status: 404 }) : new Response(`${state.revision}\n`);
    }
    if (url === "https://coolify.example/api/v1/deploy") return Response.json({ deployments: [] }, { status: state.coolifyStatus });
    if (url === "https://behu.sh/sitemap.xml") return state.sitemap?.() ?? new Response(sitemapOf(state.pages));
    if (url === "https://api.indexnow.org/indexnow") return new Response(null, { status: state.indexNowStatus });
    throw new Error(`Unexpected request to ${url}`);
  };
  /** The addresses of each IndexNow submission since the last look. */
  const submissions = () => {
    const lists = state.calls.filter((call) => call.url === "https://api.indexnow.org/indexnow").map((call) => (call.body as { urlList: string[] }).urlList);
    state.calls.length = 0;
    return lists;
  };
  return { state, fetcher, submissions };
}

const sitemapOf = (pages: Record<string, string | null>) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.entries(pages).map(([path, lastmod]) => `  <url>\n    <loc>https://behu.sh${path}</loc>\n${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ""}  </url>`).join("\n")}
</urlset>
`;

describe.skipIf(!serverUrl)("CMS site", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: ReturnType<typeof createApp>;
  let owner = "";
  let reader = "";
  let store: LocalObjectStore;

  beforeAll(async () => {
    database = await createTestDatabase();
    store = new LocalObjectStore(await mkdtemp(join(tmpdir(), "hush-cms-media-")));
    app = createApp({ db: database.db, media: store });
    owner = await ownerSession(database.db);
    reader = await createToken(database.db, { name: "website-build", scopes: ["posts:read"] }, systemActor("test"));
  });
  afterAll(async () => { await database?.drop(); });

  const call = (method: string, path: string, body?: RequestInit["body"], type = "application/json", token = owner) => app.request(path, {
    method, body, headers: { ...credentials(token), ...(body ? { "content-type": type } : {}) },
  });
  const read = (response: Response) => response.json() as Promise<Record<string, any>>;
  const revision = async () => (await database.db.select().from(siteState))[0]!.revision;
  const changedPaths = async (after: number) => (await database.db.select().from(siteChanges))
    .filter((row) => row.revision > after).map((row) => row.path).sort();

  test("CMS-SITE-001 exports published posts as hush-seo files that render exactly like the stored post", async () => {
    const markdown = validPost().markdown.replace("## How does it work?",
      '![The Dictation settings on a Mac](media/exported/settings.png)\n\n## How does it work?');
    const post = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "exported", keyword: "exported guide", markdown }))));
    await call("PUT", `/v1/posts/${post.id}/media/settings.png`, await png(1400), "image/png");
    const published = await read(await call("POST", `/v1/posts/${post.id}/publish`));
    await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "still-a-draft", keyword: "still a draft" })));

    expect((await call("GET", "/v1/site/export", undefined, undefined, "nope")).status).toBe(401);
    const revisionResponse = await app.request("/v1/site/revision");
    expect(revisionResponse.headers.get("cache-control")).toBe("no-store");
    expect(Number(await revisionResponse.text())).toBe(await revision());
    const exported = await read(await call("GET", "/v1/site/export", undefined, undefined, reader));
    expect(exported.revision).toBe(await revision());
    expect(exported.files.map((file: { path: string }) => file.path)).toEqual(["en/exported.md"]);

    const [file] = exported.files;
    const { article, problems } = parseArticle(file.markdown);
    expect(problems).toEqual([]);
    expect(article!.front).toMatchObject({ slug: "exported", draft: false, published: published.publishedAt.slice(0, 10), schema: ["BlogPosting"] });
    expect(article!.front.secondaryKeywords).toEqual(["offline dictation mac", "local speech to text"]);
    expect(article!.body).toBe(markdown);

    // The image original comes back byte for byte, and the file renders to the stored HTML.
    expect(file.media).toEqual([{ path: "en/media/exported/settings.png", sha256: expect.stringMatching(/^[0-9a-f]{64}$/), contentType: "image/png" }]);
    const original = await call("GET", `/v1/media/${file.media[0].sha256}`, undefined, undefined, reader);
    expect(original.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await original.arrayBuffer());
    expect(Buffer.from(bytes).equals(await png(1400))).toBe(true);
    const rendered = await renderArticle(article!, {
      knownPaths: new Set(["/", "/blog", "/blog/exported", "/blog/authors/clemens-kressmann"]),
      loadImage: async () => ({ bytes, source: "original" }),
    });
    expect(rendered.problems).toEqual([]);
    expect(rendered.post!.html).toBe(published.rendition.html);
    expect((await call("GET", `/v1/media/${"0".repeat(64)}`, undefined, undefined, reader)).status).toBe(404);
  });

  test("CMS-SITE-002 every change to a public page takes the next site revision; draft edits do not", async () => {
    const draft = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "revisioned", keyword: "revisioned guide" }))));
    let before = await revision();
    await call("PATCH", `/v1/posts/${draft.id}`, JSON.stringify({ title: "How to dictate on a Mac without the cloud, a full guide" }));
    expect(await revision()).toBe(before);

    await call("POST", `/v1/posts/${draft.id}/publish`);
    expect(await revision()).toBe(before + 1);
    expect(await changedPaths(before)).toEqual(["/blog", "/blog/revisioned"]);

    before = await revision();
    await call("PATCH", `/v1/posts/${draft.id}`, JSON.stringify({ slug: "renamed" }));
    expect(await changedPaths(before)).toEqual(["/blog", "/blog/renamed", "/blog/revisioned"]);

    before = await revision();
    await call("POST", `/v1/posts/${draft.id}/unpublish`);
    expect(await changedPaths(before)).toEqual(["/blog", "/blog/renamed"]);

    // A scheduled post changes the site only when it goes live.
    const scheduled = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ lang: "de", slug: "geplant", keyword: "geplanter artikel", markdown: validPost().markdown.replace("## Frequently asked questions", "## Häufige Fragen") }))));
    const response = await read(await call("POST", `/v1/posts/${scheduled.id}/schedule`, JSON.stringify({ publishedAt: new Date(Date.now() + 2_000).toISOString() })));
    expect(response.error ?? response.status).toBe("scheduled");
    before = await revision();
    await Bun.sleep(2_100);
    expect((await publishDuePosts(database.db)).published.map((post) => post.slug)).toEqual(["geplant"]);
    expect(await changedPaths(before)).toEqual(["/de/blog", "/de/blog/geplant"]);
  });

  test("CMS-SITE-003 a site behind the CMS gets one deploy per window, and live changes go to IndexNow", async () => {
    const internet = fakeInternet(null);
    const target = await revision();
    const start = new Date();

    // The site was built without the CMS: deploy once, then wait for it.
    // Its home page was never reported; from here on only the articles change.
    let result = await syncSite(database.db, site, internet.fetcher, start);
    expect(result).toEqual({ live: 0, notified: ["https://behu.sh/"], deployRequested: true });
    const deploy = internet.state.calls.find((call) => call.url === "https://coolify.example/api/v1/deploy")!;
    internet.submissions();
    expect(deploy).toMatchObject({ authorization: "Bearer deploy-only", body: { uuid: "website-uuid", force: true } });
    result = await syncSite(database.db, site, internet.fetcher, new Date(start.getTime() + 60_000));
    expect(result.deployRequested).toBe(false);

    // The build is live: every changed page is submitted once, the deploy is done.
    internet.state.revision = target;
    result = await syncSite(database.db, site, internet.fetcher, new Date(start.getTime() + 180_000));
    expect(result.deployRequested).toBe(false);
    expect(result.notified).toEqual([
      "https://behu.sh/blog", "https://behu.sh/blog/exported", "https://behu.sh/blog/renamed", "https://behu.sh/blog/revisioned",
      "https://behu.sh/de/blog", "https://behu.sh/de/blog/geplant",
    ]);
    const submission = internet.state.calls.find((call) => call.url === "https://api.indexnow.org/indexnow")!;
    expect(submission.body).toEqual({
      host: "behu.sh", key: site.indexNowKey, keyLocation: `https://behu.sh/${site.indexNowKey}.txt`, urlList: result.notified,
    });
    internet.state.calls.length = 0;
    expect(await syncSite(database.db, site, internet.fetcher, new Date(start.getTime() + 240_000))).toEqual({ live: target, notified: [], deployRequested: false });
    expect(internet.state.calls.map((call) => call.url)).toEqual(["https://behu.sh/blog/revision.txt", "https://behu.sh/sitemap.xml"]);

    // A deploy that never shows up is asked for again after the window.
    const draft = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "late", keyword: "late guide" }))));
    await call("POST", `/v1/posts/${draft.id}/publish`);
    const later = start.getTime() + 300_000;
    expect((await syncSite(database.db, site, internet.fetcher, new Date(later))).deployRequested).toBe(true);
    expect((await syncSite(database.db, site, internet.fetcher, new Date(later + deployWindowMs - 1))).deployRequested).toBe(false);
    expect((await syncSite(database.db, site, internet.fetcher, new Date(later + deployWindowMs))).deployRequested).toBe(true);
  });

  test("CMS-SITE-004 IndexNow outages are retried; refusals are logged once and not retried", async () => {
    const internet = fakeInternet(await revision());
    const draft = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "notified", keyword: "notified guide" }))));
    await call("POST", `/v1/posts/${draft.id}/publish`);
    internet.state.revision = await revision();
    const notified = async () => (await database.db.select().from(siteState))[0]!.notifiedRevision;

    internet.state.indexNowStatus = 503;
    await expect(syncSite(database.db, site, internet.fetcher)).rejects.toThrow("IndexNow answered 503");
    expect(await notified()).toBeLessThan(internet.state.revision);

    internet.state.indexNowStatus = 403;
    const result = await syncSite(database.db, site, internet.fetcher);
    expect(result.notified).toContain("https://behu.sh/blog/notified");
    expect(await notified()).toBe(internet.state.revision);
  });

  test("CMS-SITE-005 the website's other pages are reported from the live sitemap: once at first, then once per later date, new page or removal", async () => {
    await database.db.delete(reportedPages);
    const internet = fakeInternet(await revision());
    const start = Date.now();
    const at = (minutes: number) => syncSite(database.db, site, internet.fetcher, new Date(start + minutes * 60_000));
    internet.state.pages = { "/": null, "/mic-test": null, "/audio-to-text": "2026-12-24", "/blog": "2026-12-24", "/blog/notified": "2026-12-24" };

    // The first run tells every page that is not an article's once, in one request.
    await at(0);
    expect(internet.submissions()).toEqual([["https://behu.sh/", "https://behu.sh/audio-to-text", "https://behu.sh/mic-test"]]);
    await at(1);
    expect(internet.submissions()).toEqual([]);

    // A first date, a later date and a new page go out together, once.
    Object.assign(internet.state.pages, { "/mic-test": "2026-12-25", "/audio-to-text": "2026-12-28", "/de/mikrofon-test": "2026-12-25" });
    await at(2);
    expect(internet.submissions()).toEqual([["https://behu.sh/audio-to-text", "https://behu.sh/de/mikrofon-test", "https://behu.sh/mic-test"]]);
    await at(3);
    expect(internet.submissions()).toEqual([]);

    // During a rolling update the old website may answer once more: older dates and missing pages are no news.
    const current = internet.state.pages;
    internet.state.pages = { "/": null, "/mic-test": null, "/audio-to-text": "2026-12-24" };
    await at(4);
    internet.state.pages = current;
    await at(5);
    await at(5 + removalGraceMs / 60_000);
    expect(internet.submissions()).toEqual([]);

    // A page that stays away is reported once, and again as new when it comes back.
    internet.state.pages = { "/": null, "/mic-test": "2026-12-25", "/audio-to-text": "2026-12-28" };
    await at(20);
    await at(29);
    expect(internet.submissions()).toEqual([]);
    await at(30);
    expect(internet.submissions()).toEqual([["https://behu.sh/de/mikrofon-test"]]);
    await at(31);
    expect(internet.submissions()).toEqual([]);
    internet.state.pages = current;
    await at(32);
    expect(internet.submissions()).toEqual([["https://behu.sh/de/mikrofon-test"]]);
  });

  test("CMS-SITE-006 an article edited twice on one day is reported each time, together with changed pages and never again from the sitemap", async () => {
    const internet = fakeInternet(await revision());
    internet.state.pages = { "/": null, "/blog/notified": "2026-12-28" };
    await syncSite(database.db, site, internet.fetcher);
    internet.submissions();
    const { posts } = await read(await call("GET", "/v1/posts?status=published"));
    const post = posts.find((item: { slug: string }) => item.slug === "notified");
    for (const imageAlt of ["A first edit of the picture's text.", "A second edit on the same day."]) {
      expect((await call("PATCH", `/v1/posts/${post.id}`, JSON.stringify({ imageAlt }))).status).toBe(200);
      internet.state.revision = await revision();
      internet.state.pages["/"] = imageAlt.includes("second") ? "2026-12-28" : null;
      await syncSite(database.db, site, internet.fetcher);
      await syncSite(database.db, site, internet.fetcher);
      const articles = ["https://behu.sh/blog", "https://behu.sh/blog/notified"];
      expect(internet.submissions()).toEqual([imageAlt.includes("second") ? ["https://behu.sh/", ...articles] : articles]);
    }
    // The sitemap showing the article's new day later is not a second report.
    internet.state.pages["/blog/notified"] = "2026-12-29";
    await syncSite(database.db, site, internet.fetcher);
    expect(internet.submissions()).toEqual([]);
  });

  test("CMS-SITE-007 a changed page waits for IndexNow and for nothing else; a refusal is not retried", async () => {
    await database.db.delete(reportedPages);
    const internet = fakeInternet(await revision());
    internet.state.pages = { "/": "2026-12-28" };
    await syncSite(database.db, site, internet.fetcher);
    internet.submissions();

    internet.state.pages["/"] = "2026-12-29";
    for (const status of [429, 503]) {
      internet.state.indexNowStatus = status;
      await expect(syncSite(database.db, site, internet.fetcher)).rejects.toThrow(`IndexNow answered ${status}`);
    }
    const offline = async (url: string, init?: RequestInit) => {
      if (url.includes("indexnow")) throw new TypeError("Unable to connect");
      return internet.fetcher(url, init);
    };
    await expect(syncSite(database.db, site, offline)).rejects.toThrow("Unable to connect");
    internet.submissions();
    internet.state.indexNowStatus = 200;
    await syncSite(database.db, site, internet.fetcher);
    await syncSite(database.db, site, internet.fetcher);
    expect(internet.submissions()).toEqual([["https://behu.sh/"]]);

    internet.state.pages["/"] = "2026-12-30";
    internet.state.indexNowStatus = 403;
    await syncSite(database.db, site, internet.fetcher);
    await syncSite(database.db, site, internet.fetcher);
    expect(internet.submissions()).toHaveLength(1);

    // IndexNow being down does not hold up a deploy, nor Coolify being down a report.
    const draft = await read(await call("POST", "/v1/posts", JSON.stringify(validPost({ slug: "both-down", keyword: "both down guide" }))));
    await call("POST", `/v1/posts/${draft.id}/publish`);
    const later = new Date(Date.now() + 2 * deployWindowMs);
    internet.state.pages["/"] = "2026-12-31";
    internet.state.coolifyStatus = 500;
    internet.state.indexNowStatus = 202;
    await expect(syncSite(database.db, site, internet.fetcher, later)).rejects.toThrow("Coolify refused the deploy (500)");
    expect(internet.submissions()).toEqual([["https://behu.sh/"]]);
    internet.state.pages["/"] = "2027-01-01";
    internet.state.coolifyStatus = 200;
    internet.state.indexNowStatus = 503;
    await expect(syncSite(database.db, site, internet.fetcher, later)).rejects.toThrow("IndexNow answered 503");
    expect(internet.state.calls.map((call) => call.url)).toContain("https://coolify.example/api/v1/deploy");
    internet.state.indexNowStatus = 202;
    expect((await syncSite(database.db, site, internet.fetcher, later)).deployRequested).toBe(false);
  });

  test("CMS-SITE-008 an empty, broken or foreign sitemap never removes a page and never holds up articles", async () => {
    const internet = fakeInternet(await revision());
    internet.state.pages = { "/": "2027-01-02", "/mic-test": "2027-01-02" };
    await syncSite(database.db, site, internet.fetcher);
    const before = await database.db.select().from(reportedPages).orderBy(reportedPages.path);
    internet.submissions();

    const whole = sitemapOf(internet.state.pages);
    const broken: Array<[string, () => Response]> = [
      ["empty body", () => new Response("")],
      ["no entries", () => new Response(sitemapOf({}))],
      ["cut short", () => new Response(whole.slice(0, whole.indexOf("</urlset>")))],
      ["no home page", () => new Response(sitemapOf({ "/mic-test": null }))],
      ["another site's address", () => new Response(whole.replace("https://behu.sh/mic-test", "https://evil.example/mic-test"))],
      ["an entry without an address", () => new Response(whole.replace("<loc>https://behu.sh/mic-test</loc>", ""))],
      ["an invalid date", () => new Response(whole.replaceAll("2027-01-02", "2027-13-45"))],
      ["an HTML page", () => new Response("<!doctype html><title>Maintenance</title>")],
      ["too large", () => new Response(whole + " ".repeat(maxSitemapBytes))],
      ["not found", () => new Response(whole, { status: 404 })],
      ["a server error", () => new Response(whole, { status: 502 })],
      ["a redirect", () => new Response(null, { status: 302, headers: { location: "https://evil.example/sitemap.xml" } })],
      ["a timeout", () => { throw new DOMException("The operation timed out.", "TimeoutError"); }],
    ];
    const far = Date.now() + 10 * removalGraceMs;
    for (const [name, sitemap] of broken) {
      internet.state.sitemap = sitemap;
      for (const now of [new Date(far), new Date(far + 2 * removalGraceMs)]) {
        const result = await syncSite(database.db, site, internet.fetcher, now);
        expect([name, typeof result.sitemapProblem, result.notified]).toEqual([name, "string", []]);
      }
    }
    expect(internet.submissions()).toEqual([]);
    expect(await database.db.select().from(reportedPages).orderBy(reportedPages.path)).toEqual(before);

    // An article that went live meanwhile is still reported.
    internet.state.revision = await revision();
    const { posts } = await read(await call("GET", "/v1/posts?status=published"));
    await call("POST", `/v1/posts/${posts.find((item: { slug: string }) => item.slug === "both-down").id}/unpublish`);
    internet.state.revision = await revision();
    expect((await syncSite(database.db, site, internet.fetcher)).notified).toContain("https://behu.sh/blog/both-down");

    // Without a key nothing is reported, so the sitemap is not read.
    internet.submissions();
    await syncSite(database.db, { ...site, indexNowKey: undefined }, internet.fetcher);
    expect(internet.state.calls.map((call) => call.url)).toEqual(["https://behu.sh/blog/revision.txt"]);
  });
});

test("CMS-SITE-008 reads the sitemap the website generates", async () => {
  expect(parseSitemap(sitemapOf({ "/": null, "/a?b=1&amp;c=2": "2026-12-28T10:00:00Z" }), site.url)).toEqual([
    { path: "/", lastmod: null }, { path: "/a?b=1&c=2", lastmod: "2026-12-28T10:00:00Z" },
  ]);
  await expect(readSitemap(site.url, async () => new Response("", { status: 500 }))).rejects.toThrow("The site answered 500 for its sitemap");
});
