// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Days as YYYY-MM-DD strings and inclusive windows of them. Pure date
// arithmetic in UTC, so a day is always 86,400,000 ms and no time zone moves it.

export type Day = string;
/** From and to, both included. */
export type Window = { from: Day; to: Day };

const dayMs = 86_400_000;

export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export const addDays = (day: Day, days: number): Day => new Date(Date.parse(`${day}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);

/** Days from a to b: 0 for the same day, negative when b is earlier. */
export const daysBetween = (a: Day, b: Day) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / dayMs);

/** How many days a window holds. */
export const lengthOf = (window: Window) => daysBetween(window.from, window.to) + 1;

/** Every day of a window, in order. */
export const daysOf = (window: Window): Day[] => Array.from({ length: Math.max(0, lengthOf(window)) }, (_day, index) => addDays(window.from, index));

/** clemii reports every number in one time zone: US Pacific, as Google Search Console and the CMS's imports do. */
export const timeZone = "America/Los_Angeles";

const pacificDate = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });

/** Today's US Pacific day, whatever the server's own time zone. */
export const pacificDay = (now: Date): Day => {
  const parts = Object.fromEntries(pacificDate.formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

/**
 * The last complete day: yesterday in US Pacific time. It is complete for the
 * update counter's UTC days too, which ended 7 or 8 hours earlier.
 */
export const lastCompleteDay = (now: Date): Day => addDays(pacificDay(now), -1);

/** The hours a day runs on: US Pacific days, or the UTC days the update counter counted before it switched. */
export type DayBasis = "US Pacific" | "UTC";

/**
 * A source's days over a window: US Pacific, UTC, or UTC days then US Pacific
 * days (a window across the counter's switch). `pacificSince` is the first US
 * Pacific day; null means every day is UTC.
 */
export type WindowBasis = DayBasis | "UTC, then US Pacific";

export const basisOn = (date: Day, pacificSince: Day | null): DayBasis => (pacificSince !== null && date >= pacificSince ? "US Pacific" : "UTC");

export const basisOver = (window: Window, pacificSince: Day | null): WindowBasis => {
  const first = basisOn(window.from, pacificSince);
  return first === basisOn(window.to, pacificSince) ? first : "UTC, then US Pacific";
};

/** The window of the same length that ends the day before this one starts. */
export const previousOf = (window: Window): Window => ({ from: addDays(window.from, -lengthOf(window)), to: addDays(window.from, -1) });

export const within = (day: Day, window: Window) => day >= window.from && day <= window.to;
