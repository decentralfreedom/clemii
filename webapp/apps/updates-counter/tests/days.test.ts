// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { describe, expect, test } from "bun:test";
import {
  addDays,
  countingDay,
  countingDayEnd,
  DAY_END_GRACE_MS,
  dayEndAlarm,
  isDay,
  isPacificDay,
  PACIFIC_DAYS_SINCE,
  pacificDay,
  pacificMidnight,
} from "../src/days.ts";

const at = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;
const lengthOf = (day: string) => (countingDayEnd(day) - countingDayEnd(addDays(day, -1))) / HOUR;

describe("US Pacific days", () => {
  test("a Pacific day runs from midnight to midnight in Los Angeles", () => {
    // 07:59:59 UTC in December is 23:59:59 the evening before in Los Angeles (PST, UTC-8).
    expect(pacificDay(at("2027-01-15T07:59:59.999Z"))).toBe("2027-01-14");
    expect(pacificDay(at("2027-01-15T08:00:00.000Z"))).toBe("2027-01-15");
    // In summer Los Angeles is UTC-7 (PDT).
    expect(pacificDay(at("2027-07-15T06:59:59.999Z"))).toBe("2027-07-14");
    expect(pacificDay(at("2027-07-15T07:00:00.000Z"))).toBe("2027-07-15");
  });

  test("Pacific midnight is 08:00 UTC in standard time and 07:00 UTC in daylight saving time", () => {
    expect(pacificMidnight("2027-01-15")).toBe(at("2027-01-15T08:00:00.000Z"));
    expect(pacificMidnight("2027-07-15")).toBe(at("2027-07-15T07:00:00.000Z"));
    expect(pacificMidnight("2028-01-01")).toBe(at("2028-01-01T08:00:00.000Z"));
  });

  test("the day daylight saving time starts has 23 hours", () => {
    // Clocks go from 02:00 PST to 03:00 PDT on Sunday 14 March 2027.
    expect(pacificMidnight("2027-03-14")).toBe(at("2027-03-14T08:00:00.000Z"));
    expect(pacificMidnight("2027-03-15")).toBe(at("2027-03-15T07:00:00.000Z"));
    expect(lengthOf("2027-03-14")).toBe(23);
    expect(countingDay(at("2027-03-14T10:30:00.000Z"))).toBe("2027-03-14"); // 03:30 PDT, after the gap
    expect(countingDay(at("2027-03-15T06:59:59.999Z"))).toBe("2027-03-14");
    expect(countingDay(at("2027-03-15T07:00:00.000Z"))).toBe("2027-03-15");
  });

  test("the day daylight saving time ends has 25 hours", () => {
    // Clocks go from 02:00 PDT back to 01:00 PST on Sunday 7 November 2027.
    expect(pacificMidnight("2027-11-07")).toBe(at("2027-11-07T07:00:00.000Z"));
    expect(pacificMidnight("2027-11-08")).toBe(at("2027-11-08T08:00:00.000Z"));
    expect(lengthOf("2027-11-07")).toBe(25);
    // 01:30 happens twice that night; both belong to the 7th.
    expect(countingDay(at("2027-11-07T08:30:00.000Z"))).toBe("2027-11-07");
    expect(countingDay(at("2027-11-07T09:30:00.000Z"))).toBe("2027-11-07");
    expect(countingDay(at("2027-11-08T07:59:59.999Z"))).toBe("2027-11-07");
  });

  test("every other Pacific day has 24 hours", () => {
    for (const day of ["2027-01-01", "2027-03-13", "2027-03-15", "2027-11-06", "2027-11-08", "2027-12-31", "2028-02-29"]) {
      expect(lengthOf(day)).toBe(24);
    }
  });
});

describe("the switch from UTC to US Pacific days", () => {
  const switchDay = addDays(PACIFIC_DAYS_SINCE, -1);

  test("is fixed: Pacific days start on 23 December 2026, the switch day is 22 December", () => {
    expect(PACIFIC_DAYS_SINCE).toBe("2026-12-20");
    expect(switchDay).toBe("2026-12-19");
    expect(isPacificDay("2026-12-19")).toBe(false);
    expect(isPacificDay("2026-12-20")).toBe(true);
  });

  test("days before the switch day stay UTC days, as they were stored", () => {
    expect(countingDay(at("2026-12-15T00:00:00.000Z"))).toBe("2026-12-15");
    expect(countingDay(at("2026-12-15T23:59:59.999Z"))).toBe("2026-12-15");
    expect(countingDay(at("2026-12-18T23:59:59.999Z"))).toBe("2026-12-18");
    expect(countingDayEnd("2026-12-15")).toBe(at("2026-12-16T00:00:00.000Z"));
    expect(countingDayEnd("2026-12-18")).toBe(at("2026-12-19T00:00:00.000Z"));
    expect(lengthOf("2026-12-18")).toBe(24);
  });

  test("the switch day starts at UTC midnight and ends at the first Pacific midnight: 32 hours", () => {
    expect(countingDay(at("2026-12-19T00:00:00.000Z"))).toBe(switchDay);
    // The 8 hours after UTC midnight are still the switch day, not a new UTC or Pacific day.
    expect(countingDay(at("2026-12-20T00:00:00.000Z"))).toBe(switchDay);
    expect(countingDay(at("2026-12-20T07:59:59.999Z"))).toBe(switchDay);
    expect(countingDayEnd(switchDay)).toBe(at("2026-12-20T08:00:00.000Z"));
    expect(lengthOf(switchDay)).toBe(32);
  });

  test("from 23 December, a day is the Pacific day", () => {
    expect(countingDay(at("2026-12-20T08:00:00.000Z"))).toBe("2026-12-20");
    expect(countingDay(at("2026-12-18T07:59:59.999Z"))).toBe("2026-12-20");
    expect(countingDay(at("2026-12-18T08:00:00.000Z"))).toBe("2026-12-18");
    expect(countingDayEnd("2026-12-20")).toBe(at("2026-12-18T08:00:00.000Z"));
    expect(lengthOf("2026-12-20")).toBe(24);
  });

  test("every instant around the switch belongs to exactly one day, in order, with no gap", () => {
    let previous = countingDay(at("2026-12-17T00:00:00.000Z"));
    for (let t = at("2026-12-17T00:00:00.000Z"); t < at("2026-12-20T00:00:00.000Z"); t += 60_000) {
      const day = countingDay(t);
      // An instant lies inside its day: after the previous day's end, before its own.
      expect(t).toBeLessThan(countingDayEnd(day));
      expect(t).toBeGreaterThanOrEqual(countingDayEnd(addDays(day, -1)));
      expect(day >= previous).toBe(true);
      previous = day;
    }
  });

  test("a day's alarm fires two minutes after its end", () => {
    expect(DAY_END_GRACE_MS).toBe(2 * 60_000);
    expect(dayEndAlarm("2026-12-18")).toBe(at("2026-12-19T00:02:00.000Z"));
    expect(dayEndAlarm(switchDay)).toBe(at("2026-12-20T08:02:00.000Z"));
    expect(dayEndAlarm("2027-03-14")).toBe(at("2027-03-15T07:02:00.000Z"));
  });
});

describe("calendar days", () => {
  test("validates and adds calendar days without a time zone", () => {
    expect(isDay("2026-12-31")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2027-02-29")).toBe(false);
    expect(isDay("2026-12-1")).toBe(false);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-15", -1)).toBe("2027-03-14");
    expect(addDays("2027-11-07", 1)).toBe("2027-11-08");
  });
});
