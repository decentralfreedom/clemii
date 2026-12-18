// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The update-check counter (PRD: privacy-first usage counts, R1 and R3), a
// separate service in front of updates.clemii.com. Insights depends only on
// this contract, never on the counter's code:
//
//   GET <INSIGHTS_COUNTER_URL>/v1/daily?from=YYYY-MM-DD&to=YYYY-MM-DD
//   Authorization: Bearer <INSIGHTS_COUNTER_TOKEN>
//   200 {
//     "countingSince": "YYYY-MM-DD" | null,   // the first UTC day it counted, optional
//     "days": [{ "day": "YYYY-MM-DD", "kind": "appcast_check" | "zip" | "dmg", "version": "0.1.0-alpha.14", "count": 12 }]
//   }
//
// Daily totals per UTC day only: appcast_check counts the installs that
// checked for updates that day (deduplicated within the day), zip the update
// archives and dmg the disk images delivered, per app version. A day without a
// row had none. Rows of other kinds are ignored, so the counter can add kinds.
import { z } from "zod";
import type { Day } from "./days";

export const counterKinds = ["appcast_check", "zip", "dmg"] as const;
export type CounterKind = (typeof counterKinds)[number];
export type CounterRow = { day: Day; kind: CounterKind; version: string; count: number };
export type CounterDaily = { countingSince: Day | null; days: CounterRow[] };

export interface CounterClient {
  daily(from: Day, to: Day): Promise<CounterDaily>;
}

const responseSchema = z.object({
  countingSince: z.iso.date().nullable().optional(),
  days: z.array(z.object({
    day: z.iso.date(),
    kind: z.string(),
    version: z.string().max(64),
    count: z.number().int().min(0),
  }).loose()),
}).loose();

export class CounterError extends Error {}

/** Reads the counter over HTTPS with its bearer token; fails after 10 seconds. */
export function httpCounterClient(url: string, token: string, fetcher: typeof fetch = fetch): CounterClient {
  return {
    async daily(from, to) {
      const address = new URL("/v1/daily", url);
      address.search = new URLSearchParams({ from, to }).toString();
      const response = await fetcher(address, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new CounterError(`The update counter answered ${response.status}`);
      const parsed = responseSchema.safeParse(await response.json());
      if (!parsed.success) throw new CounterError("The update counter's answer does not match its contract");
      const days = parsed.data.days.flatMap((row) => (counterKinds as readonly string[]).includes(row.kind)
        ? [{ day: row.day, kind: row.kind as CounterKind, version: row.version, count: row.count }] : []);
      const first = days.reduce<Day | null>((earliest, row) => (earliest === null || row.day < earliest ? row.day : earliest), null);
      return { countingSince: parsed.data.countingSince ?? first, days };
    },
  };
}
