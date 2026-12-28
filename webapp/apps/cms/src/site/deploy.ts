// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Keeps the website in step with the CMS. Each minute the scheduler compares
// the site revision the CMS holds with the one the live site serves:
// - behind: it asks Coolify to deploy the website (whose build pulls the
//   export), at most once per deploy window, so changes made meanwhile ride
//   along with the next deploy;
// - ahead of what search engines were told: it submits the changed pages to
//   IndexNow, so publishing, editing and unpublishing reach Bing and others in
//   minutes. Google does not take IndexNow; it reads the sitemap.
// Comparing with what is live instead of watching deploys means it also notices
// changes that went live with an ordinary code deploy.
//
// Each page's changes have exactly one source, so none is reported twice:
// - articles and the blog indexes, every path in site_changes: the revision,
//   which also counts a second edit on the same day (the sitemap has days only);
// - every other page: the live sitemap, compared with reported_pages.
// Both go out in one submission, and both count as told only once it is answered.
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { SiteConfig } from "../config";
import type { Database } from "../db/client";
import { reportedPages, siteChanges, siteState } from "../db/schema";
import { readSitemap, type SitePage } from "./sitemap";

/** A deploy normally takes two to three minutes; after this long it is asked for again. */
export const deployWindowMs = 20 * 60_000;
/**
 * A page missing from the sitemap counts as removed only after this long: during a rolling update
 * the old and the new website answer in turns, and one of them does not know the page.
 */
export const removalGraceMs = 10 * 60_000;
/** No request may hold up the scheduler's other work (due posts, backups). */
const requestTimeoutMs = 10_000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
export type SyncResult = {
  live: number;
  notified: string[];
  deployRequested: boolean;
  /** Why the sitemap could not be used this time; articles were still reported. */
  sitemapProblem?: string;
};

/** The revision the live site was built from; a site built without the CMS serves none (0). */
export async function liveRevision(site: SiteConfig, fetcher: Fetch = fetch) {
  const response = await fetcher(new URL("/blog/revision.txt", site.url).toString(), {
    headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(requestTimeoutMs),
  });
  if (response.status === 404) return 0;
  if (!response.ok) throw new Error(`The site answered ${response.status} for its revision`);
  const revision = Number((await response.text()).trim());
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("The site served an invalid revision");
  return revision;
}

export async function syncSite(db: Database, site: SiteConfig, fetcher: Fetch = fetch, now = new Date()): Promise<SyncResult> {
  const live = await liveRevision(site, fetcher);
  const [state] = await db.select().from(siteState);
  const result: SyncResult = { live, notified: [], deployRequested: false };

  // Neither service may hold up the other: IndexNow being down not what readers see, Coolify
  // being down not the reports of what is live. Coolify's error is thrown once both had their turn.
  let deployError: unknown;
  if (state!.revision > live) {
    const waiting = state!.deployRequestedAt && state!.deployRevision! > live
      && now.getTime() - state!.deployRequestedAt.getTime() < deployWindowMs;
    if (!waiting) {
      try {
        await requestDeploy(site, fetcher);
        await db.update(siteState).set({ deployRevision: state!.revision, deployRequestedAt: now }).where(eq(siteState.id, 1));
        result.deployRequested = true;
      } catch (error) {
        deployError = error;
      }
    }
  }

  const articles = live > state!.notifiedRevision
    ? (await db.selectDistinct({ path: siteChanges.path }).from(siteChanges)
      .where(and(gt(siteChanges.revision, state!.notifiedRevision), lte(siteChanges.revision, live)))).map((row) => row.path)
    : [];
  // Without a key nothing can be reported, so nothing is remembered as reported either.
  let pages: PageChanges = { told: [], removed: [], missing: [], back: [] };
  if (site.indexNowKey) {
    try {
      pages = await pageChanges(db, await readSitemap(site.url, fetcher), now);
    } catch (error) {
      result.sitemapProblem = String(error);
    }
  }

  const urls = [...articles, ...pages.told.map((page) => page.path), ...pages.removed].sort().map((path) => new URL(path, site.url).toString());
  if (urls.length && site.indexNowKey) await submitToIndexNow(site, urls, fetcher, live);
  await db.transaction(async (tx) => {
    if (live > state!.notifiedRevision) await tx.update(siteState).set({ notifiedRevision: live }).where(eq(siteState.id, 1));
    if (pages.told.length) {
      await tx.insert(reportedPages).values(pages.told)
        .onConflictDoUpdate({ target: reportedPages.path, set: { lastmod: sql`excluded.lastmod`, missingSince: null } });
    }
    if (pages.removed.length) await tx.delete(reportedPages).where(inArray(reportedPages.path, pages.removed));
    if (pages.missing.length) await tx.update(reportedPages).set({ missingSince: now }).where(inArray(reportedPages.path, pages.missing));
    if (pages.back.length) await tx.update(reportedPages).set({ missingSince: null }).where(inArray(reportedPages.path, pages.back));
  });
  if (deployError) throw deployError;
  result.notified = urls;
  return result;
}

type PageChanges = {
  /** New pages and pages with a later date than reported. */
  told: SitePage[];
  /** Pages the sitemap has not listed for the whole grace period. */
  removed: string[];
  /** Pages it stopped listing just now, and pages it lists again. */
  missing: string[];
  back: string[];
};

/** What the sitemap says that search engines have not been told, for the pages site_changes does not cover. */
async function pageChanges(db: Database, sitemap: SitePage[], now: Date): Promise<PageChanges> {
  const covered = new Set((await db.selectDistinct({ path: siteChanges.path }).from(siteChanges)).map((row) => row.path));
  const reported = new Map((await db.select().from(reportedPages)).filter((row) => !covered.has(row.path)).map((row) => [row.path, row]));
  const listed = new Map(sitemap.filter((page) => !covered.has(page.path)).map((page) => [page.path, page]));
  const gone = [...reported.values()].filter((row) => !listed.has(row.path));
  return {
    told: [...listed.values()].filter((page) => {
      const before = reported.get(page.path);
      return !before || isLater(page.lastmod, before.lastmod);
    }),
    removed: gone.filter((row) => row.missingSince && now.getTime() - row.missingSince.getTime() >= removalGraceMs).map((row) => row.path),
    missing: gone.filter((row) => !row.missingSince).map((row) => row.path),
    back: [...reported.values()].filter((row) => row.missingSince && listed.has(row.path)).map((row) => row.path),
  };
}

/** An earlier or absent date is the old website answering once more, or a rollback: no news. */
const isLater = (lastmod: string | null, before: string | null) =>
  lastmod !== null && (before === null || Date.parse(lastmod) > Date.parse(before));

/**
 * Coolify's deploy endpoint, with a token that may only deploy the website.
 * `force` makes Coolify build: without it, Coolify reuses the image of the
 * current commit, which still holds the previous export ("Build step skipped").
 * Coolify's forced builds run without the Docker cache, so they take minutes.
 */
async function requestDeploy(site: SiteConfig, fetcher: Fetch) {
  const response = await fetcher(new URL("/api/v1/deploy", site.coolify.url).toString(), {
    method: "POST",
    headers: { authorization: `Bearer ${site.coolify.token}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ uuid: site.coolify.websiteUuid, force: true }),
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  if (!response.ok) throw new Error(`Coolify refused the deploy (${response.status})`);
}

/** https://www.indexnow.org/documentation: one request for up to 10,000 URLs of one host. */
async function submitToIndexNow(site: SiteConfig, urls: string[], fetcher: Fetch, revision: number) {
  const origin = new URL(site.url);
  const response = await fetcher("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: origin.host,
      key: site.indexNowKey,
      keyLocation: new URL(`/${site.indexNowKey}.txt`, origin).toString(),
      urlList: urls,
    }),
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  if (response.status === 200 || response.status === 202) return;
  // Rate limits and server errors pass; the next tick retries them.
  if (response.status === 429 || response.status >= 500) throw new Error(`IndexNow answered ${response.status}`);
  // Any other answer (403: key file not found, 422: URLs not on the host) would
  // fail again on every retry, so it is logged once and the revision counts as done.
  console.error(JSON.stringify({ level: "error", message: "IndexNow refused the submission", status: response.status, revision, urls }));
}
