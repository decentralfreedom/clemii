// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The update-check counter (PRD: privacy-first usage counts, R1 and R3), the
// Worker in front of updates.clemii.com (apps/updates-counter). Insights
// depends only on its read API, never on its code:
//
//   GET <INSIGHTS_COUNTER_URL>/v1/totals?from=YYYY-MM-DD&to=YYYY-MM-DD   (at most 366 days)
//   Authorization: Bearer <INSIGHTS_COUNTER_TOKEN>
//   200 { "from": "…", "to": "…", "partial_day": "YYYY-MM-DD" | null,
//         "time_zone": "America/Los_Angeles", "pacific_days_since": "2026-12-23",
//         "totals": [{ "day": "YYYY-MM-DD", "kind": "appcast_check" | "zip" | "delta" | "dmg", "version": "0.1.0-alpha.14", "count": 12 }] }
//
// A day on or after pacific_days_since is a US Pacific day (time_zone); an
// earlier day is a UTC day, and the day before it is the switch day, which
// ran from UTC midnight to Pacific midnight (32 hours). A counter that names
// no basis (before the switch shipped) counts UTC days only.
//
// Daily totals only: appcast_check counts the installs that
// checked for updates that day (deduplicated within the day), zip the update
// archives (version from the file name, "0.1.0-alpha.17-build.26"), delta the
// delta updates (the build pair, "26-23": to build 26 from 23) and dmg the
// disk images delivered. A range request counts once, at byte 0. A day without a
// row had none; the day still being counted (partial_day) is left out. Rows of
// other kinds are ignored, so the counter can add kinds.
import { z } from "zod";
import { addDays, timeZone, type Day } from "./days";

export const counterKinds = ["appcast_check", "zip", "delta", "dmg"] as const;
export type CounterKind = (typeof counterKinds)[number];
export type CounterRow = { day: Day; kind: CounterKind; version: string; count: number };
/** pacificSince: the counter's first US Pacific day; earlier days are UTC days, and null means every day is. */
export type CounterDaily = { countingSince: Day | null; pacificSince: Day | null; days: CounterRow[] };

export interface CounterClient {
  daily(from: Day, to: Day): Promise<CounterDaily>;
}

const responseSchema = z.object({
  partial_day: z.iso.date().nullable().optional(),
  time_zone: z.string().optional(),
  pacific_days_since: z.iso.date().optional(),
  totals: z.array(z.object({
    day: z.iso.date(),
    kind: z.string(),
    version: z.string().max(64),
    count: z.number().int().min(0),
  }).loose()),
}).loose();

export class CounterError extends Error {}

/** The counter answers at most this many days per request. */
const maxDays = 366;

/**
 * Reads the counter over HTTPS with its bearer token, in requests of at most
 * 366 days; each fails after 10 seconds. The first counted day is the
 * earliest day with a row in the range read.
 */
export function httpCounterClient(url: string, token: string, fetcher: typeof fetch = fetch): CounterClient {
  const read = async (from: Day, to: Day) => {
    const address = new URL("/v1/totals", url);
    address.search = new URLSearchParams({ from, to }).toString();
    const response = await fetcher(address, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new CounterError(`The update counter answered ${response.status}`);
    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) throw new CounterError("The update counter's answer does not match its contract");
    const { time_zone: zone, pacific_days_since: since } = parsed.data;
    if ((zone === undefined) !== (since === undefined) || (zone !== undefined && zone !== timeZone)) {
      throw new CounterError("The update counter names a day basis Insights does not know");
    }
    return { rows: parsed.data.totals.filter((row) => row.day !== parsed.data.partial_day), pacificSince: since ?? null };
  };
  return {
    async daily(from, to) {
      const rows = [];
      let pacificSince: Day | null = null;
      for (let start = from; start <= to; start = addDays(start, maxDays)) {
        const end = addDays(start, maxDays - 1);
        const part = await read(start, end < to ? end : to);
        rows.push(...part.rows);
        pacificSince = part.pacificSince;
      }
      const days = rows.flatMap((row) => (counterKinds as readonly string[]).includes(row.kind)
        ? [{ day: row.day, kind: row.kind as CounterKind, version: row.version, count: row.count }] : []);
      const first = days.reduce<Day | null>((earliest, row) => (earliest === null || row.day < earliest ? row.day : earliest), null);
      return { countingSince: first, pacificSince, days };
    },
  };
}
