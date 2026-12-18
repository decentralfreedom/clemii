// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// DOWNLOAD-005: a page's Referer reduced to the source its download buttons carry.
import { describe, expect, test } from "bun:test";
import { downloadPath } from "../shared/releases";
import { sourceOfHost, sourceOfPageView, validSource, withDownloadSource } from "./download-source";

const ownHost = "clemii.com";
const from = (referer: string | null, fetchSite: string | null = "cross-site") => sourceOfPageView({ referer, fetchSite, ownHost });

describe("the source of a page view", () => {
  test("keeps only the registrable domain of another site, never a path, query or subdomain", () => {
    expect(from("https://www.producthunt.com/posts/clemii?ref=abc")).toBe("producthunt.com");
    expect(from("https://blog.example.co.uk/2026/12/dictation")).toBe("example.co.uk");
    expect(from("https://someone.github.io/")).toBe("github.io");
    expect(from("http://news.example.org")).toBe("example.org");
    expect(from("https://XN--BCHER-KVA.DE/")).toBe("xn--bcher-kva.de");
    expect(from("https://bücher.de/")).toBe("xn--bcher-kva.de");
  });

  test("names known search engines, assistants and social sites by one fixed name", () => {
    const cases: Record<string, string> = {
      "https://www.google.com/": "google.com", "https://www.google.de/": "google.com", "https://www.google.co.uk/": "google.com",
      "https://gemini.google.com/": "gemini.google.com", "https://www.bing.com/": "bing.com", "https://duckduckgo.com/": "duckduckgo.com",
      "https://search.brave.com/": "search.brave.com", "https://www.ecosia.org/": "ecosia.org", "https://yandex.ru/": "yandex.com",
      "https://chatgpt.com/": "chatgpt.com", "https://chat.openai.com/": "chatgpt.com", "https://www.perplexity.ai/": "perplexity.ai",
      "https://t.co/": "x.com", "https://twitter.com/": "x.com", "https://x.com/": "x.com",
      "https://l.facebook.com/": "facebook.com", "https://m.facebook.com/": "facebook.com", "https://lnkd.in/": "linkedin.com",
      "https://www.linkedin.com/": "linkedin.com", "https://out.reddit.com/": "reddit.com", "https://old.reddit.com/r/macapps": "reddit.com",
      "https://news.ycombinator.com/item?id=1": "news.ycombinator.com", "https://www.youtube.com/": "youtube.com", "https://youtu.be/x": "youtube.com",
      "https://www.producthunt.com/": "producthunt.com", "https://github.com/decentralfreedom/clemii": "github.com", "https://bsky.app/": "bsky.app",
    };
    for (const [referer, source] of Object.entries(cases)) expect([referer, from(referer)]).toEqual([referer, source]);
  });

  test("no referrer is direct, unless the visit came from this site", () => {
    expect(from(null, "none")).toBe("direct");
    expect(from(null, null)).toBe("direct");
    expect(from(null, "cross-site")).toBe("direct");
    expect(from("", "none")).toBe("direct");
    // This site sends no Referer, so a reload or a full navigation here says so only in Fetch Metadata.
    expect(from(null, "same-origin")).toBeUndefined();
    expect(from(null, "same-site")).toBeUndefined();
  });

  test("this site, its subdomains and its former domain never count as a source", () => {
    for (const referer of ["https://clemii.com/blog", "https://go.clemii.com/x", "https://www.clemii.com/", "https://behu.sh/", "https://updates.behu.sh/"]) {
      expect(from(referer)).toBeUndefined();
    }
    expect(sourceOfPageView({ referer: "http://127.0.0.1:4173/", fetchSite: "same-origin", ownHost: "127.0.0.1" })).toBeUndefined();
  });

  test("drops junk and anything that is not a public domain", () => {
    for (const referer of ["not a url", "android-app://com.google.android.gm/", "javascript:alert(1)", "file:///etc/passwd", "https://127.0.0.1/", "https://[2001:db8::1]/",
      "https://localhost/", "https://intranet/", "https://example.invalidtld/", "https://a..b/", "https://com/", "data:text/html,x"]) {
      expect([referer, from(referer)]).toEqual([referer, undefined]);
    }
  });
});

describe("a download link's via", () => {
  test("accepts exactly what a page view produces, and every fixed name maps to itself", () => {
    for (const source of ["direct", "producthunt.com", "google.com", "x.com", "news.ycombinator.com", "gemini.google.com", "search.brave.com", "chatgpt.com", "yandex.com", "example.co.uk"]) {
      expect(validSource(source)).toBe(source);
      if (source !== "direct") expect(sourceOfHost(source)).toBe(source);
    }
  });

  test("rejects anything else", () => {
    for (const via of [undefined, null, "", "Direct", "www.google.com", "google.de", "twitter.com", "https://google.com", "google.com/", "clemii.com", "behu.sh",
      "127.0.0.1", "<b>", "a b.com", "foo", `${"a".repeat(100)}.com`]) {
      expect([via, validSource(via)]).toEqual([via, undefined]);
    }
  });
});

describe("a served page's download links", () => {
  const page = `<html><head><title>x</title></head><body><a href="/download?from=%2Fblog%2Fa">Download</a><a href="/download?from=%2F">Get</a><a href="/releases">Notes</a></body></html>`;

  test("carry the visit's source, and the page hands it to buttons rendered later", () => {
    const html = withDownloadSource(page, "producthunt.com");
    expect(html).toContain(`<meta name="clemii-download-source" content="producthunt.com"></head>`);
    expect(html).toContain(`href="/download?from=%2Fblog%2Fa&amp;via=producthunt.com"`);
    expect(html).toContain(`href="/download?from=%2F&amp;via=producthunt.com"`);
    expect(html).toContain(`href="/releases"`);
  });

  test("stay as they are without a source, and never take a value a page view cannot produce", () => {
    expect(withDownloadSource(page, undefined)).toBe(page);
    expect(withDownloadSource(page, `"><script>alert(1)</script>`)).toBe(page);
    expect(withDownloadSource(page, "www.google.com")).toBe(page);
  });

  test("the browser builds the same link, and campaign tags win over via", () => {
    expect(downloadPath("/blog/a", "", "producthunt.com")).toBe("/download?from=%2Fblog%2Fa&via=producthunt.com");
    expect(downloadPath("/", "?utm_source=newsletter&utm_medium=email", "google.com")).toBe("/download?from=%2F&utm_source=newsletter&utm_medium=email");
    expect(downloadPath("/")).toBe("/download?from=%2F");
  });
});
