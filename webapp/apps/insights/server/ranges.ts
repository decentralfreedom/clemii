// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard's date ranges: the last 7, 30 or 90 complete UTC days, or a
// custom range of complete days, each compared with the period before it.
import { addDays, daysBetween, isDay, lastCompleteUtcDay, type Window } from "./days";

export const presets = { "7d": 7, "30d": 30, "90d": 90 } as const;
export type Preset = keyof typeof presets;
/** The longest custom range: a year. */
export const maxRangeDays = 366;
/** The earliest day a range may start: the website's first counted visits came later. */
export const earliestDay = "2026-01-01";

export function presetRange(preset: Preset, now: Date): Window {
  const to = lastCompleteUtcDay(now);
  return { from: addDays(to, 1 - presets[preset]), to };
}

/** A custom range of complete days, or why it cannot be one. */
export function customRange(from: string, to: string, now: Date): { range: Window; problem?: undefined } | { range?: undefined; problem: string } {
  if (!isDay(from) || !isDay(to)) return { problem: "Use days as YYYY-MM-DD." };
  if (from > to) return { problem: "The first day must not be after the last." };
  const last = lastCompleteUtcDay(now);
  if (to > last) return { problem: `The last day can be ${last} at the latest: today is still being counted.` };
  if (from < earliestDay) return { problem: `The first day can be ${earliestDay} at the earliest.` };
  if (daysBetween(from, to) + 1 > maxRangeDays) return { problem: `A range is at most ${maxRangeDays} days.` };
  return { range: { from, to } };
}
