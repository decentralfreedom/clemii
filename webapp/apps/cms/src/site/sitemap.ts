// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Reads the live site's sitemap for the IndexNow reports (deploy.ts). The
// answer decides which pages count as gone, so anything but a whole, plausible
// sitemap of this site is an error and never "no pages": a wrong status, a
// redirect, a body cut short or too large, no entries, no home page, an address
// of another site or a date nobody can read.

/** A page as the sitemap lists it: its path on the site, and the date of its last real change if it has one. */
export type SitePage = { path: string; lastmod: string | null };

/** Far more than the site has, and with removals still within IndexNow's 10,000 addresses a request. */
const maxPages = 5_000;
export const maxSitemapBytes = 2 * 1024 * 1024;
const timeoutMs = 10_000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The sitemap protocol's dates: 2026-12-28, or with a time and its zone. */
const w3cDate = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXML = (value: string) => value.trim().replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => entities[name]!);

export function parseSitemap(xml: string, siteUrl: string): SitePage[] {
  const { origin } = new URL(siteUrl);
  const list = /^\s*(?:<\?xml[^>]*\?>\s*)?<urlset\b[^>]*>([\s\S]*)<\/urlset>\s*$/.exec(xml)?.[1];
  if (list === undefined) throw new Error("The sitemap is not a complete <urlset>");
  const entry = /<url>([\s\S]*?)<\/url>/g;
  if (list.replace(entry, "").trim()) throw new Error("The sitemap holds something other than <url> entries");
  const pages = new Map<string, SitePage>();
  for (const [, body] of list.matchAll(entry)) {
    const locations = [...body!.matchAll(/<loc>([^<]*)<\/loc>/g)];
    const url = locations.length === 1 ? URL.parse(unescapeXML(locations[0]![1]!)) : null;
    if (!url) throw new Error("A sitemap entry has no valid <loc>");
    if (url.origin !== origin || url.username || url.password || url.hash) throw new Error(`The sitemap lists an address that is not a page of ${origin}`);
    const lastmod = /<lastmod>([^<]*)<\/lastmod>/.exec(body!)?.[1]?.trim() ?? null;
    if (lastmod !== null && (!w3cDate.test(lastmod) || Number.isNaN(Date.parse(lastmod)))) throw new Error(`The sitemap gives ${url.pathname} an invalid date`);
    const path = `${url.pathname}${url.search}`;
    pages.set(path, { path, lastmod });
  }
  if (!pages.has("/")) throw new Error("The sitemap does not list the home page");
  if (pages.size > maxPages) throw new Error(`The sitemap lists more than ${maxPages} pages`);
  return [...pages.values()];
}

export async function readSitemap(siteUrl: string, fetcher: Fetch = fetch): Promise<SitePage[]> {
  const response = await fetcher(new URL("/sitemap.xml", siteUrl).toString(), {
    // Another address could be another site's; the site serves its sitemap without a redirect.
    redirect: "manual", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status !== 200) throw new Error(`The site answered ${response.status} for its sitemap`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    // Leaving the loop cancels the rest of the download.
    if (size > maxSitemapBytes) throw new Error("The sitemap is too large");
    chunks.push(chunk);
  }
  return parseSitemap(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)), siteUrl);
}
