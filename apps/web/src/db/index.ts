import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// Two ways to reach the database, with the same schema and queries:
//
// - DATABASE_URL set: a real Postgres server. In production this is the
//   shared Supabase project, through its connection pooler.
// - DATABASE_URL not set: PGlite, a copy of Postgres that runs inside this
//   Node process and keeps its files in data/pglite. This is for running the
//   app on your Mac with no setup. Only one process can open that folder at a
//   time, so stop `npm run dev` before running `npm run db:studio` on it.
export const DATABASE_URL = process.env.DATABASE_URL || null;
export const PGLITE_DIR = process.env.PGLITE_DIR || "./data/pglite";

// On Vercel there is no lasting disk, so a PGlite database would be thrown
// away. Refuse to start rather than lose data.
if (!DATABASE_URL && process.env.VERCEL) {
  throw new Error("DATABASE_URL is not set. On Vercel it must point at the Supabase database.");
}

type Db = PostgresJsDatabase<typeof schema>;

function connect(): Db {
  if (DATABASE_URL) {
    // prepare: false because Supabase's pooler in transaction mode (port
    // 6543) does not support prepared statements.
    const client = postgres(DATABASE_URL, { prepare: false, max: Number(process.env.DATABASE_POOL_MAX) || 5 });
    return drizzlePostgres(client, { schema });
  }
  // The two drivers return the same query builder. Typing both as the
  // postgres-js one keeps every query written once.
  return drizzlePglite(new PGlite(PGLITE_DIR), { schema }) as unknown as Db;
}

// Reuse one connection across hot reloads in development.
const globalForDb = globalThis as unknown as { __db?: Db };
export const db = globalForDb.__db ?? connect();
if (process.env.NODE_ENV !== "production") globalForDb.__db = db;

export { schema };
