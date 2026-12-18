// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { describe, expect, test } from "bun:test";
import { classify, dayEnd, isDelivery, utcDay, versionFromAgent } from "../src/classify.ts";

describe("User-Agent parsing", () => {
  test("reads the version Sparkle sends for clemii", () => {
    expect(versionFromAgent("clemii/0.1.0 Sparkle/2.9.0")).toBe("0.1.0");
    expect(versionFromAgent("clemii/1.2 Sparkle/2.9.0")).toBe("1.2");
    expect(versionFromAgent("clemii/1.10.3 Sparkle/2.10.0-beta.1")).toBe("1.10.3");
  });

  test("reads the release from the form the app sends from alpha 16", () => {
    expect(versionFromAgent("clemii/0.1.0-alpha.16 (24) Sparkle/2.9.0")).toBe("0.1.0-alpha.16");
    expect(versionFromAgent("clemii/0.1.0-beta.1 (30) Sparkle/2.10.0")).toBe("0.1.0-beta.1");
    expect(versionFromAgent("clemii/1.0.0 (40) Sparkle/2.10.0")).toBe("1.0.0");
    expect(versionFromAgent("clemii/0.1.0-alpha.16 Sparkle/2.9.0")).toBe("0.1.0-alpha.16");
  });

  test("rejects a malformed release or build", () => {
    for (const agent of [
      "clemii/0.1.0-alpha.16 () Sparkle/2.9.0",
      "clemii/0.1.0-alpha.16 (24a) Sparkle/2.9.0",
      "clemii/0.1.0-alpha.16 (1234567) Sparkle/2.9.0",
      "clemii/0.1.0-alpha.16(24) Sparkle/2.9.0",
      "clemii/0.1.0-Alpha.16 (24) Sparkle/2.9.0",
      "clemii/0.1.0-alpha.16.1 (24) Sparkle/2.9.0",
      "clemii/0.1.0-alpha.16 (24) (25) Sparkle/2.9.0",
      "clemii/0.1.0-thisslugistoolong.1 (24) Sparkle/2.9.0",
    ]) {
      expect(versionFromAgent(agent)).toBe("other");
    }
  });

  test("keeps builds released as hush apart", () => {
    expect(versionFromAgent("hush/0.1.0 Sparkle/2.8.1")).toBe("hush-0.1.0");
  });

  test("counts every other agent as other and never returns the raw string", () => {
    const agents = [
      null,
      "",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      "curl/8.7.1",
      "clemii/0.1.0",
      "clemii/0.1.0 Sparkle/2.9.0 extra",
      "Clemii/0.1.0 Sparkle/2.9.0",
      "clemii/0.1.0-alpha Sparkle/2.9.0",
      "clemii/1.2.3.4.5 Sparkle/2.9.0",
      "clemii/0.1.0 Sparkle/2.9.0\nX-Injected: 1",
      "clemii/0.1.0 Sparkle/2.9.0 (Macintosh; 192.168.1.20)",
      `clemii/${"9".repeat(200)} Sparkle/2.9.0`,
      "evil/0.1.0 Sparkle/2.9.0",
    ];
    for (const agent of agents) expect(versionFromAgent(agent)).toBe("other");
  });
});

describe("kinds", () => {
  const sparkle = "clemii/0.1.0 Sparkle/2.9.0";

  test("an appcast request is an update check with the agent's version", () => {
    expect(classify("/alpha/appcast.xml", sparkle)).toEqual({ kind: "appcast_check", version: "0.1.0" });
    expect(classify("/alpha/appcast.xml", "curl/8.7.1")).toEqual({ kind: "appcast_check", version: "other" });
  });

  test("an update ZIP is counted with the release in its name", () => {
    expect(classify("/alpha/clemii-0.1.0-alpha.14-build.23.zip", sparkle)).toEqual({
      kind: "zip",
      version: "0.1.0-alpha.14-build.23",
    });
    expect(classify("/alpha/clemii-1.0.0-build.40.zip", sparkle)).toEqual({ kind: "zip", version: "1.0.0-build.40" });
    expect(classify("/alpha/clemii-strange.zip", sparkle)).toEqual({ kind: "zip", version: "other" });
  });

  test("a delta update is counted with its build pair", () => {
    expect(classify("/alpha/clemii23-22.delta", sparkle)).toEqual({ kind: "delta", version: "23-22" });
    expect(classify("/alpha/hush18-17.delta", sparkle)).toEqual({ kind: "delta", version: "hush-18-17" });
    for (const path of ["/alpha/clemii23.delta", "/alpha/clemii-23-22.delta", "/alpha/clemii23-22-21.delta", "/alpha/clemiixx-22.delta"]) {
      expect(classify(path, sparkle)).toEqual({ kind: "delta", version: "other" });
    }
  });

  test("a DMG is counted with its release, the moving latest name, or other", () => {
    expect(classify("/downloads/clemii-0.1.0-alpha.14-build.23.dmg", null)).toEqual({
      kind: "dmg",
      version: "0.1.0-alpha.14-build.23",
    });
    expect(classify("/downloads/hush-0.1.0-alpha.6-build.15.dmg", null)).toEqual({
      kind: "dmg",
      version: "hush-0.1.0-alpha.6-build.15",
    });
    expect(classify("/downloads/hush-latest.dmg", null)).toEqual({ kind: "dmg", version: "latest" });
    expect(classify("/downloads/someone-else.dmg", null)).toEqual({ kind: "dmg", version: "other" });
  });

  test("anything else is passed through without counting", () => {
    for (const path of [
      "/",
      "/alpha/clemii-0.1.0-alpha.14-build.23.md",
      "/alpha/appcast.xml/extra",
      "/downloads/clemii-0.1.0-alpha.14-build.23.zip",
      "/downloads/",
      "/ALPHA/appcast.xml",
      "/alpha/../downloads/x.dmg",
      "/v1/totals",
    ]) {
      expect(classify(path, sparkle)).toBeNull();
    }
  });
});

describe("deliveries", () => {
  test("GET with 200, 206 or 304 counts", () => {
    expect(isDelivery("GET", 200, null)).toBe(true);
    expect(isDelivery("GET", 206, "bytes=0-1023")).toBe(true);
    expect(isDelivery("GET", 304, null)).toBe(true);
  });

  test("a later range of the same file does not count again", () => {
    expect(isDelivery("GET", 206, "bytes=1024-2047")).toBe(false);
    expect(isDelivery("GET", 206, "bytes=-500")).toBe(false);
  });

  test("HEAD, errors and other methods do not count", () => {
    expect(isDelivery("HEAD", 200, null)).toBe(false);
    expect(isDelivery("POST", 200, null)).toBe(false);
    expect(isDelivery("GET", 404, null)).toBe(false);
    expect(isDelivery("GET", 416, "bytes=0-")).toBe(false);
    expect(isDelivery("GET", 500, null)).toBe(false);
  });
});

describe("UTC days", () => {
  test("a day runs from midnight to midnight UTC", () => {
    expect(utcDay(Date.parse("2026-12-18T23:59:59.999Z"))).toBe("2026-12-18");
    expect(utcDay(Date.parse("2026-12-19T00:00:00.000Z"))).toBe("2026-12-19");
    expect(dayEnd("2026-12-31")).toBe(Date.parse("2027-01-01T00:00:00.000Z"));
  });
});
