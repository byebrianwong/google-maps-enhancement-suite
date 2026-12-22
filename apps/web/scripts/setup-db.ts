// Brings the database up to date: runs migrations, then adds the starter
// place types if they are missing. Runs before `npm run dev` and before
// `npm run build`.
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { seed } from "../src/db/seed";
import { openDb } from "./open-db";

// Supabase's transaction pooler (port 6543) can run these, but a direct or
// session-mode connection (port 5432) is safer for schema changes. Set
// DATABASE_MIGRATION_URL to one of those to use it here.
const MIGRATIONS = { migrationsFolder: "./drizzle", migrationsSchema: "maps_enhancement_suite", migrationsTable: "__drizzle_migrations" };

async function main() {
  const opened = openDb();
  try {
    if (opened.kind === "postgres") await migratePostgres(opened.db, MIGRATIONS);
    else await migratePglite(opened.db as unknown as PgliteDatabase, MIGRATIONS);
    await seed(opened.db);
  } finally {
    await opened.close();
  }
  console.log(`Database ready (${opened.where}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
