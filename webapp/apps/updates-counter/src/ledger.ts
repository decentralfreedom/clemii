// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { KINDS, type Countable, type Kind } from "./classify.ts";

/**
 * The part of a Durable Object's SQLite storage (`ctx.storage.sql`) the counter
 * uses. Tests run the same statements against bun:sqlite.
 */
export interface Sql {
  exec(query: string, ...bindings: (string | number)[]): {
    toArray(): Record<string, unknown>[];
    readonly rowsWritten: number;
  };
}

/** One stored total. This is the only shape that leaves a day's ledger. */
export interface Total {
  kind: Kind;
  version: string;
  count: number;
}

export interface DailyTotal extends Total {
  day: string;
}

export type RecordResult = "counted" | "duplicate" | "closed" | "full";

const SALT_BYTES = 32;

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/**
 * Most visitor hashes kept in memory for one day. At about 100 bytes each this
 * stays near 25 MB, well inside a Durable Object's 128 MB. Beyond it, counting
 * pauses for the rest of the day rather than counting a Mac twice.
 */
export const MAX_VISITORS_PER_DAY = 250_000;

/**
 * One day of counting (see `days.ts`), kept in that day's Durable Object.
 *
 * The salt and the visitor hashes live only in this object's memory: they are
 * never written to storage, so no backup or point-in-time recovery of the
 * storage contains them. They are gone at day end (`forgetVisitors`), or earlier
 * when the object leaves memory (after 70 to 140 seconds without requests), so
 * later repeats count again and totals are an upper bound. Storage holds the day,
 * a closed flag and the totals (kind, version, count), nothing else.
 */
export class DayLedger {
  private salt: string | null = null;
  private readonly seen = new Set<string>();

  constructor(
    private readonly sql: Sql,
    private readonly randomBytes: (length: number) => Uint8Array = (length) =>
      crypto.getRandomValues(new Uint8Array(length)),
  ) {}

  migrate(): void {
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS totals (kind TEXT NOT NULL, version TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (kind, version)) WITHOUT ROWID",
    );
  }

  private meta(key: string): string | null {
    const row = this.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
    return row ? String(row.value) : null;
  }

  /** The day this ledger counts, once it has counted anything. */
  day(): string | null {
    return this.meta("day");
  }

  isClosed(): boolean {
    return this.meta("closed") !== null;
  }

  /** True until the first request of the day has been recorded. */
  needsOpening(): boolean {
    return !this.isClosed() && this.day() === null;
  }

  /**
   * Counts one delivery unless the same address and User-Agent already counted
   * for this kind and version today. The address and User-Agent are only hashed
   * with the day's salt, in memory; neither is written anywhere.
   */
  async record(day: string, countable: Countable, ip: string, userAgent: string): Promise<RecordResult> {
    if (this.isClosed()) return "closed";
    const known = this.day();
    if (known !== null && known !== day) return "closed";
    if (known === null) this.sql.exec("INSERT OR IGNORE INTO meta (key, value) VALUES ('day', ?)", day);
    this.salt ??= hex(this.randomBytes(SALT_BYTES));
    const salt = this.salt;

    const hash = await sha256([salt, countable.kind, countable.version, ip, userAgent].join("\n"));
    // The day may have closed (and the salt gone) while the hash was computed.
    if (this.isClosed() || this.salt !== salt) return "closed";
    if (this.seen.has(hash)) return "duplicate";
    if (this.seen.size >= MAX_VISITORS_PER_DAY) return "full";
    this.seen.add(hash);
    this.sql.exec(
      "INSERT INTO totals (kind, version, count) VALUES (?, ?, 1) ON CONFLICT (kind, version) DO UPDATE SET count = count + 1",
      countable.kind,
      countable.version,
    );
    return "counted";
  }

  totals(): Total[] {
    return this.sql
      .exec("SELECT kind, version, count FROM totals ORDER BY kind, version")
      .toArray()
      .map((row) => ({ kind: row.kind as Kind, version: String(row.version), count: Number(row.count) }));
  }

  /** Day end, first step: forget the salt and every hash, and stop counting. */
  forgetVisitors(): void {
    this.salt = null;
    this.seen.clear();
    this.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('closed', '1')");
  }

  /** Day end, last step, once the totals are archived. */
  clearTotals(): void {
    this.sql.exec("DELETE FROM totals");
  }

  /** How many visitor hashes and salts this ledger holds in memory; tests use it. */
  heldInMemory(): { hashes: number; salts: number } {
    return { hashes: this.seen.size, salts: this.salt === null ? 0 : 1 };
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^[0-9A-Za-z.\-]{1,64}$/;

function isTotal(value: Total): boolean {
  return (
    KINDS.includes(value.kind) &&
    VERSION.test(value.version) &&
    Number.isSafeInteger(value.count) &&
    value.count > 0
  );
}

/** The archive of daily totals, kept in one Durable Object. */
export class TotalsTable {
  constructor(
    private readonly sql: Sql,
    private readonly transaction: <T>(work: () => T) => T,
  ) {}

  migrate(): void {
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS daily_totals (day TEXT NOT NULL, kind TEXT NOT NULL, version TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (day, kind, version)) WITHOUT ROWID",
    );
  }

  /** Stores a finished day, replacing what an earlier attempt stored for it. */
  replaceDay(day: string, totals: Total[]): void {
    if (!DAY.test(day) || !totals.every(isTotal)) throw new TypeError("invalid totals");
    this.transaction(() => {
      this.sql.exec("DELETE FROM daily_totals WHERE day = ?", day);
      for (const total of totals) {
        this.sql.exec(
          "INSERT INTO daily_totals (day, kind, version, count) VALUES (?, ?, ?, ?)",
          day,
          total.kind,
          total.version,
          total.count,
        );
      }
    });
  }

  range(from: string, to: string): DailyTotal[] {
    return this.sql
      .exec(
        "SELECT day, kind, version, count FROM daily_totals WHERE day >= ? AND day <= ? ORDER BY day, kind, version",
        from,
        to,
      )
      .toArray()
      .map((row) => ({
        day: String(row.day),
        kind: row.kind as Kind,
        version: String(row.version),
        count: Number(row.count),
      }));
  }
}
