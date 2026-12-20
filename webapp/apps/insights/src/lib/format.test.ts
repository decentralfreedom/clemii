// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-DAYS: a day is a calendar day end to end. Day strings are never
// turned into a local time, so every label reads the same in any time zone.
import { afterAll, describe, expect, test } from "bun:test";
import { addDays, daysBetween, daysOf, lastCompleteDay } from "../../server/days";
import { presetRange } from "../../server/ranges";
import { clampNote, countDays, formatCounted, formatDay, formatWindow, freshness } from "./format";

const original = process.env.TZ;
afterAll(() => { process.env.TZ = original; });

describe.each(["America/Los_Angeles", "Europe/Berlin", "Pacific/Auckland", "UTC"])("in %s", (zone) => {
  test("13 December stays 13 December in every label and every day calculation", () => {
    process.env.TZ = zone;
    // The zone took effect: a day read as local time would move (the bug these labels must never have).
    if (zone === "America/Los_Angeles") expect(new Date("2026-12-13T00:00:00Z").getDate()).toBe(12);
    expect(formatDay("2026-12-13")).toBe("13 Dec");
    expect(formatDay("2026-12-13", true)).toBe("13 Dec 2026");
    expect(formatWindow({ from: "2026-12-11", to: "2026-12-17" })).toBe("11 Dec to 17 Dec 2026");
    expect(formatWindow({ from: "2026-12-28", to: "2027-01-03" })).toBe("28 Dec 2026 to 3 Jan 2027");
    expect(addDays("2026-12-13", 1)).toBe("2026-12-14");
    expect(addDays("2027-03-28", 1)).toBe("2027-03-29"); // a European clock change
    expect(addDays("2027-04-04", 1)).toBe("2027-04-05"); // New Zealand's
    expect(daysBetween("2026-12-11", "2026-12-17")).toBe(6);
    expect(daysOf({ from: "2026-12-11", to: "2026-12-13" })).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
    // The same instant is 18 December in Los Angeles whatever the server's zone: the range ends on the 17th.
    expect(lastCompleteDay(new Date("2026-12-18T10:00:00Z"))).toBe("2026-12-17");
    expect(presetRange("7d", new Date("2026-12-18T10:00:00Z"))).toEqual({ from: "2026-12-11", to: "2026-12-17" });
  });
});

describe("counted days", () => {
  test("a number is labelled with exactly the days it covers, and says when counting started inside the period", () => {
    const period = { from: "2026-11-19", to: "2026-12-18" };
    expect(formatCounted({ from: "2026-11-21", to: "2026-12-18" }, period, "US Pacific days")).toBe("21 Nov to 18 Dec 2026, US Pacific days; counting started 21 Nov");
    // One day reads as one day, not "18 Dec to 18 Dec".
    expect(formatWindow({ from: "2026-12-18", to: "2026-12-18" })).toBe("18 Dec 2026");
    expect(formatCounted({ from: "2026-12-18", to: "2026-12-18" }, period, "UTC days")).toBe("18 Dec 2026, UTC days; counting started 18 Dec");
    expect(formatCounted(period, period, "UTC days")).toBe("19 Nov to 18 Dec 2026, UTC days");
    expect(formatCounted({ from: "2026-11-19", to: "2026-12-10" }, period, "UTC days")).toBe("19 Nov to 10 Dec 2026, UTC days; counted until 10 Dec");
    expect(formatCounted(null, period, "UTC days")).toBe("UTC days");
    expect(countDays({ from: "2026-11-21", to: "2026-12-18" })).toBe(28);
  });
});

describe("short day notes", () => {
  const period = { from: "2026-11-19", to: "2026-12-18" };
  test("a headline number notes only the days that differ from the period", () => {
    expect(clampNote(period, period)).toBeNull();
    expect(clampNote(null, period)).toBeNull();
    expect(clampNote({ from: "2026-11-21", to: "2026-12-18" }, period)).toBe("21 Nov to 18 Dec");
    expect(clampNote({ from: "2026-12-17", to: "2026-12-18" }, period)).toBe("17 to 18 Dec");
    expect(clampNote({ from: "2026-12-18", to: "2026-12-18" }, period)).toBe("Only 18 Dec");
    expect(clampNote({ from: "2026-11-19", to: "2026-12-10" }, period)).toBe("19 Nov to 10 Dec");
  });
  test("the header names the latest counted day, and the source that lags behind it", () => {
    expect(freshness("2026-12-19", "2026-12-19")).toBe("Data to 19 Dec");
    expect(freshness("2026-12-18", "2026-12-19")).toBe("Data to 19 Dec; website to 18 Dec");
    expect(freshness("2026-12-19", "2026-12-17")).toBe("Data to 19 Dec; app to 17 Dec");
    expect(freshness("2026-12-19", null)).toBe("Data to 19 Dec");
    expect(freshness(null, null)).toBeNull();
  });
});
