// Opens the database for a one-off script, the same way the app picks it:
// DATABASE_MIGRATION_URL or DATABASE_URL if set, otherwise the local PGlite
// folder. Scripts open their own connection and must call close(), because
// a PGlite folder can only be open in one process at a time.
import { mkdirSync } from "node:fs";
import { loadEnvConfig } from "@next/env";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/db/schema";

export type ScriptDb = PostgresJsDatabase<typeof schema>;

export type Opened =
  | { kind: "postgres"; db: ScriptDb; where: string; close: () => Promise<void> }
  | { kind: "pglite"; db: ScriptDb; where: string; close: () => Promise<void> };

export function openDb(): Opened {
  // Read .env.local and friends the way `next dev` does, so a script and the
  // app use the same database. Values already set in the shell win.
  loadEnvConfig(process.cwd());
  const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
  if (url) {
    const client = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
    const where = new URL(url).host;
    return { kind: "postgres", db: drizzlePostgres(client, { schema }), where, close: () => client.end() };
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. On Vercel it must point at the Supabase database.");
  const dir = process.env.PGLITE_DIR || "./data/pglite";
  mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  // Both drivers give the same query builder; see src/db/index.ts.
  const db = drizzlePglite(client, { schema }) as unknown as ScriptDb;
  return { kind: "pglite", db, where: dir, close: () => client.close() };
}
