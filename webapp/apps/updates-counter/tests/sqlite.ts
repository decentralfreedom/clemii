// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { Database } from "bun:sqlite";
import type { Sql } from "../src/ledger.ts";

/**
 * A Durable Object's `ctx.storage.sql` over a real SQLite database, so the
 * ledger's statements run unchanged in unit tests.
 */
export function sqliteStorage(): { sql: Sql; db: Database; transaction: <T>(work: () => T) => T } {
  const db = new Database(":memory:");
  const sql: Sql = {
    exec(query, ...bindings) {
      const statement = db.query(query);
      if (/^\s*select/i.test(query)) {
        const rows = statement.all(...bindings) as Record<string, unknown>[];
        return { toArray: () => rows, rowsWritten: 0 };
      }
      const { changes } = statement.run(...bindings);
      return { toArray: () => [], rowsWritten: changes };
    },
  };
  return { sql, db, transaction: (work) => db.transaction(work)() };
}

/** Every value stored in every table, as text, to search for personal data. */
export function everyStoredValue(db: Database): string[] {
  const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  return tables.flatMap(({ name }) =>
    (db.query(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]).flatMap((row) =>
      Object.values(row).map(String),
    ),
  );
}
