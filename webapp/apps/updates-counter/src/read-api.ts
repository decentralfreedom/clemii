// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { addDays, countingDay, isDay, PACIFIC_DAYS_SINCE, TIME_ZONE } from "./days.ts";
import type { DailyTotal, Total } from "./ledger.ts";

export interface ReadDeps {
  /** The READ_TOKEN secret; without it the endpoint stays closed. */
  token: string | undefined;
  now(): number;
  archived(from: string, to: string): Promise<DailyTotal[]>;
  /** The running totals of a day that has not ended yet. */
  live(day: string): Promise<Total[]>;
}

const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/**
 * Compares the presented token with the secret in constant time: both are hashed
 * to 32 bytes first, so neither the length nor the first differing byte shows
 * in the timing.
 */
export async function tokenMatches(presented: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(presented), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  return difference === 0;
}

function bearer(request: Request): string | null {
  const match = /^Bearer ([\x21-\x7e]{1,512})$/.exec(request.headers.get("authorization") ?? "");
  return match ? match[1]! : null;
}

/**
 * GET /v1/totals?from=YYYY-MM-DD&to=YYYY-MM-DD with "Authorization: Bearer <token>".
 * Returns daily totals only. Today's totals are still running and are marked.
 *
 * Days from `pacific_days_since` on are US Pacific days (`time_zone`); earlier
 * days are UTC days, the last of them the switch day, which runs from UTC
 * midnight to the first Pacific midnight (32 hours). See `days.ts`.
 */
export async function readTotals(request: Request, deps: ReadDeps): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/v1/totals") return json(404, { error: "not_found" });
  if (request.method !== "GET") return json(405, { error: "method_not_allowed" }, { allow: "GET" });
  if (!deps.token) return json(503, { error: "not_configured" });

  const presented = bearer(request);
  if (presented === null || !(await tokenMatches(presented, deps.token))) {
    return json(401, { error: "unauthorized" }, { "www-authenticate": 'Bearer realm="updates-counter"' });
  }

  const today = countingDay(deps.now());
  const to = url.searchParams.get("to") ?? today;
  const from = url.searchParams.get("from") ?? (isDay(to) ? addDays(to, -29) : to);
  if (!isDay(from) || !isDay(to) || from > to) return json(400, { error: "invalid_range" });
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS + 1 > MAX_DAYS) return json(400, { error: "range_too_long" });

  const totals: DailyTotal[] = await deps.archived(from, to);
  const partialDay = from <= today && today <= to ? today : null;
  if (partialDay !== null) {
    for (const total of await deps.live(partialDay)) totals.push({ day: partialDay, ...total });
  }
  return json(200, {
    from,
    to,
    partial_day: partialDay,
    time_zone: TIME_ZONE,
    pacific_days_since: PACIFIC_DAYS_SINCE,
    totals,
  });
}
