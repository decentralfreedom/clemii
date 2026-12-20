// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// How numbers and days read on the dashboard: the absolute number first, the
// change second; "<5" as the server sends it; days as calendar dates, never
// moved by the browser's time zone.
import type { Dashboard, Shown } from "./api";

const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** A count for reading: the number, "<5", "hidden" (so that a "<5" cannot be worked out from a total), or a dash when unknown. */
export const formatShown = (value: Shown | undefined) => (value === null || value === undefined ? "–" : typeof value === "string" ? value : integer.format(value));

/** A count for a chart: hidden and unknown counts are gaps. */
export const toPlot = (value: Shown | undefined) => (typeof value === "number" ? value : null);

export const formatNumber = (value: number) => integer.format(value);
/** A rate with at most one decimal: 5.2 per 100. */
export const formatRate = (value: number) => decimal.format(value);

export function formatChange(change: Dashboard["kpis"]["pageviews"]["change"]) {
  if (!change) return null;
  const sign = change.delta > 0 ? "+" : change.delta < 0 ? "−" : "±";
  const delta = `${sign}${integer.format(Math.abs(change.delta))}`;
  const percent = change.percent === null ? null : `${change.percent > 0 ? "+" : change.percent < 0 ? "−" : "±"}${decimal.format(Math.abs(change.percent))}%`;
  return { delta, percent, direction: change.delta > 0 ? "up" as const : change.delta < 0 ? "down" as const : "same" as const };
}

export const formatShare = (share: number | null) => (share === null ? "–" : `${decimal.format(share * 100)}%`);
/** A share of a total in whole percent, as the source table and the summary both read it: 27%. */
export const formatPercent = (share: number) => `${Math.round(share * 100)}%`;

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
/** An axis tick: 0, 800, 1.2K, 3M. */
export const formatCompact = (value: number) => (Math.abs(value) < 1000 ? integer.format(value) : compact.format(value));

/** The change in words for a sentence: "up 279% (+184)", "down 12", "the same". */
export function describeChange(change: Dashboard["kpis"]["pageviews"]["change"]) {
  const formatted = formatChange(change);
  if (!formatted || !change) return null;
  if (formatted.direction === "same") return "the same";
  const word = formatted.direction === "up" ? "up" : "down";
  const delta = integer.format(Math.abs(change.delta));
  return formatted.percent ? `${word} ${decimal.format(Math.abs(change.percent!))}% (${formatted.delta})` : `${word} ${delta}`;
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 13 Dec; with the year when asked. */
export const formatDay = (day: string, withYear = false) => {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return `${date} ${months[month - 1]}${withYear ? ` ${year}` : ""}`;
};

/** 7 Dec to 13 Dec 2026 (or across years, both with theirs); one day is 18 Dec 2026. */
export const formatWindow = (window: { from: string; to: string } | null) => {
  if (!window) return "no days yet";
  if (window.from === window.to) return formatDay(window.from, true);
  const sameYear = window.from.slice(0, 4) === window.to.slice(0, 4);
  return `${formatDay(window.from, !sameYear)} to ${formatDay(window.to, true)}`;
};

/** How many days a window holds. */
export const countDays = (window: { from: string; to: string }) => Math.round((Date.parse(`${window.to}T00:00:00Z`) - Date.parse(`${window.from}T00:00:00Z`)) / 86_400_000) + 1;

/**
 * The days a number covers, and where they sit in the period when counting
 * started (or stopped) inside it: "21 Nov to 18 Dec 2026, US Pacific days;
 * counting started 21 Nov". A clamped total never reads as the whole period.
 */
export function formatCounted(window: { from: string; to: string } | null, period: { from: string; to: string } | null, basis: string) {
  if (!window) return basis;
  const notes = [
    ...(period && window.from > period.from ? [`counting started ${formatDay(window.from)}`] : []),
    ...(period && window.to < period.to ? [`counted until ${formatDay(window.to)}`] : []),
  ];
  return `${formatWindow(window)}, ${basis}${notes.length ? `; ${notes.join(", ")}` : ""}`;
}

/** A few days in a row's few characters: "18 to 19 Dec", "21 Nov to 19 Dec", "18 Dec". */
export function shortDays(window: { from: string; to: string }) {
  if (window.from === window.to) return formatDay(window.from);
  const sameMonth = window.from.slice(0, 7) === window.to.slice(0, 7);
  return sameMonth ? `${Number(window.from.slice(8))} to ${formatDay(window.to)}` : `${formatDay(window.from)} to ${formatDay(window.to)}`;
}

/**
 * The short note a headline number shows when it covers fewer days than the
 * period ("18 to 19 Dec", "21 Nov to 19 Dec", "Only 18 Dec"), so a clamped
 * total never reads as the whole period; null when it covers every day.
 */
export function clampNote(window: { from: string; to: string } | null, period: { from: string; to: string } | null) {
  if (!window || !period) return null;
  if (window.from === period.from && window.to === period.to) return null;
  return window.from === window.to ? `Only ${formatDay(window.from)}` : shortDays(window);
}

/** The last day each source has counted, in one phrase for the page header: "Data to 19 Dec" or "Data to 19 Dec; website to 18 Dec". */
export function freshness(website: string | null | undefined, counter: string | null | undefined) {
  const latest = [website, counter].filter((day): day is string => Boolean(day)).sort().at(-1);
  if (!latest) return null;
  if (website && counter && website !== counter) return `Data to ${formatDay(latest)}; ${website < counter ? "website" : "app"} to ${formatDay(website < counter ? website : counter)}`;
  return `Data to ${formatDay(latest)}`;
}
