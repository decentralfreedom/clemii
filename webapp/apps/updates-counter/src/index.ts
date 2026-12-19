// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { DurableObject } from "cloudflare:workers";
import type { Countable } from "./classify.ts";
import { dayEndAlarm } from "./days.ts";
import { handle } from "./handler.ts";
import { DayLedger, TotalsTable, type DailyTotal, type Total } from "./ledger.ts";
import { readTotals } from "./read-api.ts";

export interface Env {
  /** Comma-separated hostnames whose routes run this Worker. */
  ROUTE_HOSTS: string;
  /** Set only while the Worker has no routes: the origin behind workers.dev. */
  PREVIEW_ORIGIN?: string;
  /** Bearer token for GET /v1/totals, a Worker secret. */
  READ_TOKEN?: string;
}

const ARCHIVE_RETRY_MS = 60 * 60_000;
const TOTALS_STORE = "all";

interface Namespaces {
  DayCounter: DurableObjectNamespace<DayCounter>;
  TotalsStore: DurableObjectNamespace<TotalsStore>;
}

function namespaces(exports: unknown): Namespaces {
  return exports as Namespaces;
}

function totalsStore(exports: unknown): DurableObjectStub<TotalsStore> {
  const { TotalsStore } = namespaces(exports);
  return TotalsStore.get(TotalsStore.idFromName(TOTALS_STORE));
}

function dayCounter(exports: unknown, day: string): DurableObjectStub<DayCounter> {
  const { DayCounter } = namespaces(exports);
  return DayCounter.get(DayCounter.idFromName(day));
}

/** One Durable Object per counting day: the salt and visitor hashes (in memory only) and the running totals. */
export class DayCounter extends DurableObject<Env> {
  private readonly ledger: DayLedger;
  /** Whether this instance has checked the alarm of a day opened before it started. */
  private alarmChecked = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ledger = new DayLedger(ctx.storage.sql);
    void ctx.blockConcurrencyWhile(async () => this.ledger.migrate());
  }

  async record(day: string, countable: Countable, ip: string, userAgent: string): Promise<void> {
    // The day end is scheduled before anything is counted.
    if (this.ledger.needsOpening()) {
      await this.ctx.storage.setAlarm(dayEndAlarm(day));
      this.alarmChecked = true;
    } else if (!this.alarmChecked && !this.ledger.isClosed()) {
      // A day opened by an earlier deployment may carry an earlier day end (the
      // switch day, opened while days were UTC days); move it to the day's end.
      const alarm = await this.ctx.storage.getAlarm();
      if (alarm === null || alarm < dayEndAlarm(day)) await this.ctx.storage.setAlarm(dayEndAlarm(day));
      this.alarmChecked = true;
    }
    await this.ledger.record(day, countable, ip, userAgent);
  }

  async liveTotals(): Promise<Total[]> {
    return this.ledger.isClosed() ? [] : this.ledger.totals();
  }

  override async alarm(): Promise<void> {
    await this.alarmFired();
  }

  /**
   * What the day's alarm does. Reachable only through this Worker's own Durable
   * Object namespace; the integration test calls it to fire an alarm early.
   */
  async alarmFired(): Promise<void> {
    const day = this.ledger.day();
    // An alarm set before the day's end moved (the switch to US Pacific days)
    // only moves it on: a day ends at its own end, never earlier.
    if (day !== null && !this.ledger.isClosed() && Date.now() < dayEndAlarm(day)) {
      await this.ctx.storage.setAlarm(dayEndAlarm(day));
      return;
    }
    await this.endDay();
  }

  /**
   * Runs at the day's alarm. Reachable only through this Worker's own Durable
   * Object namespace (no route or URL leads here); the integration test calls it
   * to end a day without waiting for midnight.
   */
  async endDay(): Promise<void> {
    const day = this.ledger.day();
    // The salt and the hashes are forgotten first, whatever happens to the archive.
    this.ledger.forgetVisitors();
    if (day === null) return;
    try {
      await totalsStore(this.ctx.exports).replaceDay(day, this.ledger.totals());
      this.ledger.clearTotals();
    } catch (error) {
      console.error(`updates-counter: archiving a day failed (${error instanceof Error ? error.name : "unknown"})`);
      await this.ctx.storage.setAlarm(Date.now() + ARCHIVE_RETRY_MS);
    }
  }
}

/** The archive: daily totals (day, kind, version, count), nothing else. */
export class TotalsStore extends DurableObject<Env> {
  private readonly table: TotalsTable;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.table = new TotalsTable(ctx.storage.sql, (work) => ctx.storage.transactionSync(work));
    void ctx.blockConcurrencyWhile(async () => this.table.migrate());
  }

  async replaceDay(day: string, totals: Total[]): Promise<void> {
    this.table.replaceDay(day, totals);
  }

  async range(from: string, to: string): Promise<DailyTotal[]> {
    return this.table.range(from, to);
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    // If this code throws, Cloudflare sends the request on to the origin as if
    // the Worker were not there.
    ctx.passThroughOnException();
    return handle(request, {
      routeHosts: new Set(env.ROUTE_HOSTS.split(",").map((host) => host.trim()).filter(Boolean)),
      previewOrigin: env.PREVIEW_ORIGIN ?? null,
      counterFor: (day) => dayCounter(ctx.exports, day),
      readApi: (read) =>
        readTotals(read, {
          token: env.READ_TOKEN,
          now: Date.now,
          archived: (from, to) => totalsStore(ctx.exports).range(from, to),
          live: (day) => dayCounter(ctx.exports, day).liveTotals(),
        }),
      fetch: (upstream) => fetch(upstream),
      waitUntil: (promise) => ctx.waitUntil(promise),
      now: Date.now,
      log: (message) => console.error(message),
    });
  },
} satisfies ExportedHandler<Env>;
