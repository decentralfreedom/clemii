// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { describe, expect, test } from "bun:test";
import type { Countable } from "../src/classify.ts";
import { DayLedger, TotalsTable } from "../src/ledger.ts";
import { everyStoredValue, sqliteStorage } from "./sqlite.ts";

const CHECK: Countable = { kind: "appcast_check", version: "0.1.0" };
const ZIP: Countable = { kind: "zip", version: "0.1.0-alpha.14-build.23" };
const IP = "203.0.113.42";
const UA = "clemii/0.1.0 Sparkle/2.9.0";

function ledger() {
  const storage = sqliteStorage();
  const day = new DayLedger(storage.sql);
  day.migrate();
  return { ...storage, day };
}

function storedHashes(db: ReturnType<typeof sqliteStorage>["db"]): string[] {
  return (db.query("SELECT hash FROM seen").all() as { hash: string }[]).map(({ hash }) => hash);
}

describe("deduplication within one day", () => {
  test("the same address and agent count once per kind and version", async () => {
    const { day } = ledger();
    expect(await day.record("2026-12-18", CHECK, IP, UA)).toBe("counted");
    expect(await day.record("2026-12-18", CHECK, IP, UA)).toBe("duplicate");
    expect(await day.record("2026-12-18", CHECK, IP, UA)).toBe("duplicate");
    expect(day.totals()).toEqual([{ kind: "appcast_check", version: "0.1.0", count: 1 }]);
  });

  test("another address, another agent, or another file count separately", async () => {
    const { day } = ledger();
    await day.record("2026-12-18", CHECK, IP, UA);
    await day.record("2026-12-18", CHECK, "198.51.100.7", UA);
    await day.record("2026-12-18", CHECK, IP, "hush/0.1.0 Sparkle/2.8.1");
    // The same Mac checking and then downloading the update counts once for each.
    await day.record("2026-12-18", ZIP, IP, UA);
    expect(day.totals()).toEqual([
      { kind: "appcast_check", version: "0.1.0", count: 3 },
      { kind: "zip", version: "0.1.0-alpha.14-build.23", count: 1 },
    ]);
  });

  test("concurrent first requests share one salt and count once", async () => {
    const { day, db } = ledger();
    const results = await Promise.all(Array.from({ length: 20 }, () => day.record("2026-12-18", CHECK, IP, UA)));
    expect(results.filter((result) => result === "counted")).toHaveLength(1);
    expect(day.storedSecrets()).toEqual({ hashes: 1, salts: 1 });
    expect(storedHashes(db)).toHaveLength(1);
  });

  test("a day's ledger refuses requests for another day", async () => {
    const { day } = ledger();
    await day.record("2026-12-18", CHECK, IP, UA);
    expect(await day.record("2026-12-19", CHECK, IP, UA)).toBe("closed");
  });
});

describe("day change", () => {
  test("each day has its own random salt, so the same Mac gets an unrelated hash", async () => {
    const first = ledger();
    const second = ledger();
    await first.day.record("2026-12-18", CHECK, IP, UA);
    await second.day.record("2026-12-19", CHECK, IP, UA);
    const [hashOne] = storedHashes(first.db);
    const [hashTwo] = storedHashes(second.db);
    expect(hashOne).toMatch(/^[0-9a-f]{64}$/);
    expect(hashTwo).toMatch(/^[0-9a-f]{64}$/);
    expect(hashOne).not.toBe(hashTwo);
    // The same Mac counts again on the next day.
    expect(second.day.totals()).toEqual([{ kind: "appcast_check", version: "0.1.0", count: 1 }]);
  });

  test("at day end the salt and every hash are deleted and counting stops", async () => {
    const { day, db } = ledger();
    await day.record("2026-12-18", CHECK, IP, UA);
    await day.record("2026-12-18", CHECK, "198.51.100.7", UA);
    expect(day.storedSecrets()).toEqual({ hashes: 2, salts: 1 });

    day.forgetVisitors();
    expect(day.storedSecrets()).toEqual({ hashes: 0, salts: 0 });
    expect(storedHashes(db)).toEqual([]);
    expect(day.isClosed()).toBe(true);
    expect(day.needsOpening()).toBe(false);
    // A late request cannot create a new salt for a finished day.
    expect(await day.record("2026-12-18", CHECK, "192.0.2.1", UA)).toBe("closed");
    expect(day.storedSecrets()).toEqual({ hashes: 0, salts: 0 });
    // Only the totals are left, then archived and cleared.
    expect(day.totals()).toEqual([{ kind: "appcast_check", version: "0.1.0", count: 2 }]);
    day.clearTotals();
    expect(day.totals()).toEqual([]);
  });

  test("a request whose hash was computed while the day closed is not counted", async () => {
    const { day } = ledger();
    await day.record("2026-12-18", CHECK, IP, UA);
    const late = day.record("2026-12-18", CHECK, "198.51.100.7", UA);
    day.forgetVisitors();
    expect(await late).toBe("closed");
    expect(day.storedSecrets()).toEqual({ hashes: 0, salts: 0 });
  });
});

describe("what is stored", () => {
  test("no address, User-Agent or salt-free hash is ever written", async () => {
    const { day, db } = ledger();
    await day.record("2026-12-18", CHECK, IP, UA);
    await day.record("2026-12-18", ZIP, "2001:db8::1", "Mozilla/5.0 (Macintosh) Safari/605.1.15");
    const values = everyStoredValue(db).join("\n");
    for (const personal of [IP, "2001:db8::1", UA, "Mozilla", "Safari", "Sparkle"]) {
      expect(values).not.toContain(personal);
    }
    day.forgetVisitors();
    // After the day: day, closed flag and totals, nothing else.
    const tables = Object.fromEntries(
      ["meta", "seen", "totals"].map((name) => [name, db.query(`SELECT * FROM ${name}`).all()]),
    );
    expect(tables).toEqual({
      meta: [
        { key: "closed", value: "1" },
        { key: "day", value: "2026-12-18" },
      ],
      seen: [],
      totals: [
        { kind: "appcast_check", version: "0.1.0", count: 1 },
        { kind: "zip", version: "0.1.0-alpha.14-build.23", count: 1 },
      ],
    });
  });

  test("the archive holds day, kind, version and count only", () => {
    const storage = sqliteStorage();
    const table = new TotalsTable(storage.sql, storage.transaction);
    table.migrate();
    const columns = storage.db.query("PRAGMA table_info(daily_totals)").all() as { name: string }[];
    expect(columns.map(({ name }) => name)).toEqual(["day", "kind", "version", "count"]);

    table.replaceDay("2026-12-18", [{ kind: "appcast_check", version: "0.1.0", count: 2 }]);
    // A retried archive replaces the day instead of adding to it.
    table.replaceDay("2026-12-18", [{ kind: "appcast_check", version: "0.1.0", count: 3 }]);
    table.replaceDay("2026-12-19", [{ kind: "dmg", version: "latest", count: 1 }]);
    expect(table.range("2026-12-18", "2026-12-19")).toEqual([
      { day: "2026-12-18", kind: "appcast_check", version: "0.1.0", count: 3 },
      { day: "2026-12-19", kind: "dmg", version: "latest", count: 1 },
    ]);
    expect(table.range("2026-12-19", "2026-12-19")).toHaveLength(1);
  });

  test("the archive rejects anything that is not a valid total", () => {
    const storage = sqliteStorage();
    const table = new TotalsTable(storage.sql, storage.transaction);
    table.migrate();
    const invalid = [
      { kind: "appcast_check", version: "clemii/0.1.0 Sparkle/2.9.0", count: 1 },
      { kind: "ip", version: "0.1.0", count: 1 },
      { kind: "zip", version: "0.1.0", count: 1.5 },
    ];
    for (const total of invalid) {
      expect(() => table.replaceDay("2026-12-18", [total as never])).toThrow(TypeError);
    }
    expect(() => table.replaceDay("18.12.2026", [])).toThrow(TypeError);
    expect(table.range("0000-00-00", "9999-99-99")).toEqual([]);
  });
});
