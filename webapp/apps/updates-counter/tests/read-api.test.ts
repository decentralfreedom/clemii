// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { describe, expect, test } from "bun:test";
import type { DailyTotal } from "../src/ledger.ts";
import { readTotals, tokenMatches, type ReadDeps } from "../src/read-api.ts";

const TOKEN = "test-token-0123456789abcdef";
const NOW = Date.parse("2026-12-18T12:00:00Z");

function deps(overrides: Partial<ReadDeps> = {}): ReadDeps & { ranges: [string, string][] } {
  const ranges: [string, string][] = [];
  return {
    ranges,
    token: TOKEN,
    now: () => NOW,
    archived: async (from, to) => {
      ranges.push([from, to]);
      return [{ day: "2026-12-17", kind: "appcast_check", version: "0.1.0", count: 12 }] satisfies DailyTotal[];
    },
    live: async () => [{ kind: "dmg", version: "latest", count: 3 }],
    ...overrides,
  };
}

function get(path: string, authorization?: string, method = "GET") {
  return new Request(`https://counter.example.workers.dev${path}`, {
    method,
    headers: authorization ? { authorization } : {},
  });
}

describe("read endpoint auth", () => {
  test("stays closed while no token is configured", async () => {
    const response = await readTotals(get("/v1/totals", `Bearer ${TOKEN}`), deps({ token: undefined }));
    expect(response.status).toBe(503);
  });

  test("rejects a missing, malformed or wrong token without data", async () => {
    for (const authorization of [undefined, TOKEN, `Basic ${TOKEN}`, "Bearer ", "Bearer wrong", `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(0, -1)}`]) {
      const d = deps();
      const response = await readTotals(get("/v1/totals", authorization), d);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toStartWith("Bearer");
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(d.ranges).toHaveLength(0);
    }
  });

  test("returns totals, with today's running totals marked, for the right token", async () => {
    const d = deps();
    const response = await readTotals(get("/v1/totals?from=2026-12-01&to=2026-12-18", `Bearer ${TOKEN}`), d);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      from: "2026-12-01",
      to: "2026-12-18",
      partial_day: "2026-12-18",
      time_zone: "America/Los_Angeles",
      pacific_days_since: "2026-12-23",
      totals: [
        { day: "2026-12-17", kind: "appcast_check", version: "0.1.0", count: 12 },
        { day: "2026-12-18", kind: "dmg", version: "latest", count: 3 },
      ],
    });
  });

  test("marks today as the US Pacific day once days are Pacific, and the switch day as today until it ends", async () => {
    const at = async (now: string) => {
      const response = await readTotals(get("/v1/totals?from=2026-12-01&to=2027-01-31", `Bearer ${TOKEN}`), deps({ now: () => Date.parse(now) }));
      return ((await response.json()) as { partial_day: string }).partial_day;
    };
    expect(await at("2026-12-21T23:59:00Z")).toBe("2026-12-21");
    expect(await at("2026-12-22T00:00:00Z")).toBe("2026-12-22");
    // The switch day runs on until Pacific midnight, 08:00 UTC on the 23rd.
    expect(await at("2026-12-23T07:59:00Z")).toBe("2026-12-22");
    expect(await at("2026-12-23T08:00:00Z")).toBe("2026-12-23");
    // 05:00 UTC on 2 January is still 1 January in Los Angeles.
    expect(await at("2027-01-02T05:00:00Z")).toBe("2027-01-01");
  });

  test("defaults to the last 30 days and validates the range", async () => {
    const d = deps();
    await readTotals(get("/v1/totals", `Bearer ${TOKEN}`), d);
    expect(d.ranges).toEqual([["2026-11-19", "2026-12-18"]]);
    for (const query of ["from=2026-12-18&to=2026-12-01", "from=2026-02-30", "from=yesterday", "from=2024-01-01&to=2026-01-01"]) {
      expect((await readTotals(get(`/v1/totals?${query}`, `Bearer ${TOKEN}`), deps())).status).toBe(400);
    }
  });

  test("answers only GET /v1/totals", async () => {
    expect((await readTotals(get("/v1/other", `Bearer ${TOKEN}`), deps())).status).toBe(404);
    expect((await readTotals(get("/v1/totals", `Bearer ${TOKEN}`, "POST"), deps())).status).toBe(405);
  });
});

describe("token comparison", () => {
  test("matches only the identical token", async () => {
    expect(await tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(await tokenMatches(`${TOKEN}x`, TOKEN)).toBe(false);
    expect(await tokenMatches("", TOKEN)).toBe(false);
    expect(await tokenMatches(TOKEN.toUpperCase(), TOKEN)).toBe(false);
  });
});
