// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { sql, type Column } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function connectDatabase(url: string) {
  const client = postgres(url, { max: 10 });
  return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}

export type Database = ReturnType<typeof connectDatabase>["db"];

/**
 * The database's clock. The scheduler reads it once per round, so every due and
 * wait comparison in the round agrees with the due posts' `now()`, whatever the
 * clock of the machine it runs on says.
 */
export async function databaseNow(db: Database) {
  const [row] = await db.execute<{ now: string | Date }>(sql`select now() as now`);
  return new Date(row!.now);
}

/** A timestamp column equal to a JavaScript time, at the millisecond JavaScript keeps (PostgreSQL keeps microseconds). */
export const sameMillisecond = (column: Column, time: Date) => sql`date_trunc('milliseconds', ${column}) = ${time.toISOString()}::timestamptz`;
