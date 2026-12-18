// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Where a download comes from (docs/explanation/privacy-first-usage-counts.md,
// 3.3 and R4). When this server sends a page, it reduces the page's Referer to
// a source: a fixed name for known search engines and social sites, otherwise
// the registrable domain, never a full address. The page passes that source to
// its download buttons (`/download?from=<page>&via=<source>`), and /download
// records it with the download. There is no cookie and no storage: the source
// lives only in that page's links. Campaign tags (UTM) take precedence.
import { parse } from "tldts-icann";
import { downloadSourceMeta } from "../shared/releases";

/** A visit that came from no other page: typed, bookmarked or opened from an app. */
export const directSource = "direct";

/**
 * Sites known by more than one address, by the name the CMS's channels
 * (apps/cms/src/traffic/channels.ts) and Umami already use for them. Keys are
 * registrable domains, or exact host names where a subdomain is its own site.
 */
const knownHosts: Record<string, string> = {
  // AI assistants, before their parent domains.
  "chatgpt.com": "chatgpt.com", "chat.openai.com": "chatgpt.com",
  "gemini.google.com": "gemini.google.com", "copilot.microsoft.com": "copilot.microsoft.com",
  "claude.ai": "claude.ai", "perplexity.ai": "perplexity.ai",
  // Search engines.
  "search.brave.com": "search.brave.com", "bing.com": "bing.com", "duckduckgo.com": "duckduckgo.com",
  "ecosia.org": "ecosia.org", "baidu.com": "baidu.com", "startpage.com": "startpage.com",
  "qwant.com": "qwant.com", "kagi.com": "kagi.com",
  // Social sites and communities.
  "news.ycombinator.com": "news.ycombinator.com",
  "x.com": "x.com", "twitter.com": "x.com", "t.co": "x.com",
  "facebook.com": "facebook.com", "fb.com": "facebook.com", "fb.me": "facebook.com",
  "instagram.com": "instagram.com", "linkedin.com": "linkedin.com", "lnkd.in": "linkedin.com",
  "reddit.com": "reddit.com", "redd.it": "reddit.com",
  "youtube.com": "youtube.com", "youtu.be": "youtube.com",
  "threads.net": "threads.net", "threads.com": "threads.net", "bsky.app": "bsky.app",
  "producthunt.com": "producthunt.com", "github.com": "github.com",
};

/** Search engines with a domain per country (google.de, yandex.ru), by the part before the suffix. */
const knownNames: Record<string, string> = { google: "google.com", yandex: "yandex.com" };

/** clemii's own domains, now and formerly: a visit from them is not a source. */
const ownDomains = new Set(["clemii.com", "behu.sh"]);

const domainShape = /^(?=.{4,100}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * A host name reduced to a source: a known site's fixed name, else its
 * registrable domain under a public (ICANN) suffix. Undefined for anything
 * that is not such a domain: an IP address, localhost, an unknown suffix.
 */
export function sourceOfHost(host: string): string | undefined {
  const name = host.toLowerCase().replace(/\.$/, "");
  const parsed = parse(name);
  if (!parsed.isIcann || !parsed.domain || parsed.isIp || !parsed.domainWithoutSuffix) return undefined;
  const source = knownHosts[name] ?? knownHosts[parsed.domain] ?? knownNames[parsed.domainWithoutSuffix] ?? parsed.domain;
  return domainShape.test(source) ? source : undefined;
}

/**
 * The source of a page view, from its Referer and Fetch Metadata. Undefined
 * when it is not known: a visit from this site (a reload or a link here; this
 * site sends no Referer, so `Sec-Fetch-Site` tells), or a referrer that is not
 * a web address or not a domain.
 */
export function sourceOfPageView(input: { referer?: string | null; fetchSite?: string | null; ownHost: string }): string | undefined {
  if (!input.referer) {
    return input.fetchSite === "same-origin" || input.fetchSite === "same-site" ? undefined : directSource;
  }
  let host: string;
  try {
    const url = new URL(input.referer);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    host = url.hostname;
  } catch {
    return undefined;
  }
  if (host === input.ownHost) return undefined;
  const source = sourceOfHost(host);
  if (!source || ownDomains.has(source) || source === sourceOfHost(input.ownHost)) return undefined;
  return source;
}

/** A `via` from a download link, kept only when it is exactly what sourceOfPageView produces. */
export function validSource(via: string | undefined | null): string | undefined {
  if (!via) return undefined;
  if (via === directSource) return directSource;
  return sourceOfHost(via) === via && !ownDomains.has(via) ? via : undefined;
}

/**
 * A prerendered page with its source: the download links already carry it
 * (before the page's script runs, and without it), and a meta tag hands it to
 * the buttons the page renders later. Only values from sourceOfPageView, which
 * contain nothing but letters, digits, dots and dashes, are written.
 */
export function withDownloadSource(html: string, source: string | undefined) {
  if (!source || (source !== directSource && !validSource(source))) return html;
  return html
    .replace("</head>", `<meta name="${downloadSourceMeta}" content="${source}"></head>`)
    .replace(/href="(\/download\?from=[^"&]*)"/g, `href="$1&amp;via=${source}"`);
}
