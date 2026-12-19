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

/** Today's UTC day. */
export const utcDay = (now: Date): Day => now.toISOString().slice(0, 10);

/** The last complete UTC day: yesterday, as UTC sees it. */
export const lastCompleteUtcDay = (now: Date): Day => addDays(utcDay(now), -1);

/** The window of the same length that ends the day before this one starts. */
export const previousOf = (window: Window): Window => ({ from: addDays(window.from, -lengthOf(window)), to: addDays(window.from, -1) });

export const within = (day: Day, window: Window) => day >= window.from && day <= window.to;
