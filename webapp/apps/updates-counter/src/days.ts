// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

/**
 * The counting day. clemii reports every number in one time zone, US Pacific
 * (America/Los_Angeles), as Google Search Console and the website's imports do.
 * The counter counted UTC days until PACIFIC_DAYS_SINCE; from that day on a
 * day runs from Pacific midnight to Pacific midnight (23 hours when daylight
 * saving time starts, 25 when it ends).
 *
 * The day before PACIFIC_DAYS_SINCE is the switch day: it starts at UTC
 * midnight like every earlier day and ends at the first Pacific midnight after
 * it, so it lasts 32 hours (31 if daylight saving time were in effect). That
 * way every request belongs to exactly one day, and a date is never both a UTC
 * and a Pacific day: nothing is lost or counted twice, and no day's Durable
 * Object or archive row holds two kinds of day.
 */
export const TIME_ZONE = "America/Los_Angeles";

/**
 * The first US Pacific day. It must lie in the future when this code is first
 * deployed: deploy before the switch day ends in UTC (midnight UTC at the start
 * of this date), or move it later. Never change it after it has passed.
 */
export const PACIFIC_DAYS_SINCE = "2026-12-23";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const pacificParts = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function pacific(now: number): { day: string; midnight: boolean } {
  const parts: Record<string, string> = {};
  for (const part of pacificParts.formatToParts(now)) parts[part.type] = part.value;
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    midnight: parts.hour === "00" && parts.minute === "00" && parts.second === "00" && now % 1000 === 0,
  };
}

/** The UTC calendar day of an instant, "YYYY-MM-DD". */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The US Pacific calendar day of an instant, "YYYY-MM-DD". */
export function pacificDay(now: number): string {
  return pacific(now).day;
}

/** The calendar day `days` after (or before) a day. */
export function addDays(day: string, days: number): string {
  return utcDay(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS);
}

/** True for a real calendar day written "YYYY-MM-DD". */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(instant) && utcDay(instant) === value;
}

/**
 * The instant a US Pacific day starts. Pacific midnight is 08:00 UTC in
 * standard time and 07:00 UTC in daylight saving time; the clocks change at
 * 02:00, so midnight always exists and is never ambiguous.
 */
export function pacificMidnight(day: string): number {
  const utcMidnight = Date.parse(`${day}T00:00:00.000Z`);
  for (const offsetHours of [8, 7]) {
    const instant = utcMidnight + offsetHours * HOUR_MS;
    const local = pacific(instant);
    if (local.day === day && local.midnight) return instant;
  }
  throw new RangeError("no Pacific midnight");
}

/** True when the day is counted as a US Pacific day. */
export function isPacificDay(day: string): boolean {
  return day >= PACIFIC_DAYS_SINCE;
}

const SWITCH_DAY = addDays(PACIFIC_DAYS_SINCE, -1);
const PACIFIC_START = pacificMidnight(PACIFIC_DAYS_SINCE);

/** The day an instant is counted on: a UTC day before the switch, a US Pacific day after it. */
export function countingDay(now: number): string {
  if (now >= PACIFIC_START) return pacificDay(now);
  const day = utcDay(now);
  // The hours between UTC midnight and the first Pacific midnight belong to the switch day.
  return day > SWITCH_DAY ? SWITCH_DAY : day;
}

/** The instant a counting day ends, in milliseconds. */
export function countingDayEnd(day: string): number {
  if (day >= SWITCH_DAY) return pacificMidnight(addDays(day, 1));
  return Date.parse(`${day}T00:00:00.000Z`) + DAY_MS;
}

/**
 * A day's alarm fires this long after the day ends, so requests that arrived
 * before midnight finish counting first (waitUntil runs at most 30 seconds).
 */
export const DAY_END_GRACE_MS = 2 * 60_000;

/** When a counting day's Durable Object ends the day: it forgets the salt and archives the totals. */
export function dayEndAlarm(day: string): number {
  return countingDayEnd(day) + DAY_END_GRACE_MS;
}
