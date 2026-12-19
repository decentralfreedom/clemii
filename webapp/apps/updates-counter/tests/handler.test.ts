// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { describe, expect, test } from "bun:test";
import type { Countable } from "../src/classify.ts";
import { handle, type Counter, type HandlerDeps } from "../src/handler.ts";

const IP = "203.0.113.42";
const UA = "clemii/0.1.0 Sparkle/2.9.0";
const NOW = Date.parse("2026-12-18T12:00:00Z");

interface Recorded {
  day: string;
  countable: Countable;
  ip: string;
  userAgent: string;
}

function setup(counter: (day: string) => Counter, overrides: Partial<HandlerDeps> = {}) {
  const pending: Promise<unknown>[] = [];
  const logs: string[] = [];
  const upstreams: Request[] = [];
  const origin = new Response("<rss/>", {
    status: 200,
    headers: { "content-type": "application/xml", etag: '"abc"', "cache-control": "no-store" },
  });
  const deps: HandlerDeps = {
    routeHosts: new Set(["updates.clemii.com", "updates.behu.sh"]),
    previewOrigin: null,
    counterFor: counter,
    readApi: async () => new Response("read", { status: 200 }),
    fetch: async (request) => {
      upstreams.push(request);
      return origin;
    },
    waitUntil: (promise) => void pending.push(promise),
    now: () => NOW,
    log: (message) => void logs.push(message),
    countTimeoutMs: 50,
    ...overrides,
  };
  return { deps, pending, logs, upstreams, origin };
}

function recorder() {
  const calls: Recorded[] = [];
  const counter: Counter = {
    record: async (day, countable, ip, userAgent) => void calls.push({ day, countable, ip, userAgent }),
  };
  return { calls, counterFor: () => counter };
}

function updateCheck(headers: Record<string, string> = {}, path = "/alpha/appcast.xml", host = "updates.clemii.com") {
  return new Request(`https://${host}${path}`, {
    headers: { "user-agent": UA, "cf-connecting-ip": IP, ...headers },
  });
}

describe("passthrough", () => {
  test("returns the origin's own response object for a routed request", async () => {
    const { calls, counterFor } = recorder();
    const { deps, pending, upstreams, origin } = setup(counterFor);
    const request = updateCheck();
    const response = await handle(request, deps);
    expect(response).toBe(origin);
    // The request goes to the origin as it came in.
    expect(upstreams).toEqual([request]);
    await Promise.all(pending);
    expect(calls).toEqual([{ day: "2026-12-18", countable: { kind: "appcast_check", version: "0.1.0" }, ip: IP, userAgent: UA }]);
  });

  test("counts on the legacy host too", async () => {
    const { calls, counterFor } = recorder();
    const { deps, pending } = setup(counterFor);
    await handle(updateCheck({ "user-agent": "hush/0.1.0 Sparkle/2.8.1" }, "/alpha/appcast.xml", "updates.behu.sh"), deps);
    await Promise.all(pending);
    expect(calls.map(({ countable }) => countable)).toEqual([{ kind: "appcast_check", version: "hush-0.1.0" }]);
  });

  test("counts the day the request arrived, even when the origin answers after midnight", async () => {
    const { calls, counterFor } = recorder();
    let clock = Date.parse("2026-12-18T23:59:59.900Z");
    const { deps, pending } = setup(counterFor, {
      now: () => clock,
      fetch: async () => {
        clock = Date.parse("2026-12-19T00:00:00.100Z");
        return new Response("x");
      },
    });
    await handle(updateCheck(), deps);
    await Promise.all(pending);
    expect(calls[0]?.day).toBe("2026-12-18");
  });

  test("from 23 December 2026 counts the US Pacific day the request arrived", async () => {
    const { calls, counterFor } = recorder();
    // 07:30 UTC on the 24th is 23:30 on the 23rd in Los Angeles.
    let clock = Date.parse("2026-12-24T07:59:59.900Z");
    const { deps, pending } = setup(counterFor, {
      now: () => clock,
      fetch: async () => {
        clock = Date.parse("2026-12-24T08:00:00.100Z");
        return new Response("x");
      },
    });
    await handle(updateCheck(), deps);
    await Promise.all(pending);
    expect(calls[0]?.day).toBe("2026-12-23");
  });

  test("does not count what it does not recognise, and still passes it through", async () => {
    const { calls, counterFor } = recorder();
    const { deps, pending, origin } = setup(counterFor);
    for (const request of [
      updateCheck({}, "/alpha/clemii-0.1.0-alpha.14-build.23.md"),
      updateCheck({ range: "bytes=1024-2047" }, "/alpha/clemii-0.1.0-alpha.14-build.23.zip"),
      new Request("https://updates.clemii.com/alpha/appcast.xml", { method: "HEAD" }),
    ]) {
      expect(await handle(request, deps)).toBe(origin);
    }
    expect(pending).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  test("does not count an error from the origin", async () => {
    const { calls, counterFor } = recorder();
    const missing = new Response("Not found", { status: 404 });
    const { deps, pending } = setup(counterFor, { fetch: async () => missing });
    expect(await handle(updateCheck(), deps)).toBe(missing);
    expect(pending).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  test("before routes exist, workers.dev passes to the configured origin and counts", async () => {
    const { calls, counterFor } = recorder();
    const { deps, pending, upstreams } = setup(counterFor, { previewOrigin: "https://updates.clemii.com" });
    await handle(updateCheck({ range: "bytes=0-99", "if-none-match": '"abc"' }, "/alpha/appcast.xml?x=1", "counter.example.workers.dev"), deps);
    await Promise.all(pending);
    expect(upstreams[0]?.url).toBe("https://updates.clemii.com/alpha/appcast.xml?x=1");
    expect(upstreams[0]?.headers.get("range")).toBe("bytes=0-99");
    expect(upstreams[0]?.headers.get("if-none-match")).toBe('"abc"');
    expect(upstreams[0]?.headers.get("user-agent")).toBe(UA);
    expect(upstreams[0]?.redirect).toBe("manual");
    expect(calls).toHaveLength(1);
  });

  test("once routes exist, workers.dev serves only the read endpoint", async () => {
    const { counterFor } = recorder();
    const { deps, upstreams } = setup(counterFor);
    const response = await handle(updateCheck({}, "/alpha/appcast.xml", "counter.example.workers.dev"), deps);
    expect(response.status).toBe(404);
    expect(upstreams).toHaveLength(0);
    const read = await handle(new Request("https://counter.example.workers.dev/v1/totals"), deps);
    expect(await read.text()).toBe("read");
  });
});

describe("fail-open", () => {
  const failures: [string, (day: string) => Counter][] = [
    ["the store cannot be reached", () => {
      throw new Error("Durable Object namespace unavailable");
    }],
    ["the store throws", () => ({ record: async () => Promise.reject(new TypeError(`bad ${IP} ${UA}`)) })],
    ["the store is over its limit", () => ({ record: async () => Promise.reject(new Error("Exceeded allowed rows written")) })],
    ["the store never answers", () => ({ record: () => new Promise(() => {}) })],
  ];

  for (const [name, counterFor] of failures) {
    test(`when ${name}, the response is the origin's and nothing personal is logged`, async () => {
      const { deps, pending, logs, origin } = setup(counterFor);
      const response = await handle(updateCheck(), deps);
      expect(response).toBe(origin);
      expect(await response.text()).toBe("<rss/>");
      expect(response.headers.get("etag")).toBe('"abc"');
      // Counting settles (it never rejects into the runtime) within the timeout.
      const settled = await Promise.allSettled(pending);
      expect(settled.map(({ status }) => status)).toEqual(["fulfilled"]);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatch(/^updates-counter: counting skipped \((Error|TypeError)\)$/);
      for (const line of logs) {
        expect(line).not.toContain(IP);
        expect(line).not.toContain("Sparkle");
      }
    });
  }

  test("the response is returned before counting finishes", async () => {
    let release: () => void = () => {};
    const slow: Counter = { record: () => new Promise<void>((resolve) => (release = resolve)) };
    const { deps, pending, origin } = setup(() => slow, { countTimeoutMs: 10_000 });
    expect(await handle(updateCheck(), deps)).toBe(origin);
    expect(pending).toHaveLength(1);
    release();
    await Promise.all(pending);
  });

  test("an origin failure is not hidden or replaced", async () => {
    const { counterFor } = recorder();
    const { deps } = setup(counterFor, { fetch: async () => Promise.reject(new Error("network")) });
    // The runtime's passThroughOnException then sends the request to the origin.
    await expect(handle(updateCheck(), deps)).rejects.toThrow("network");
  });
});
