import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";

loadEnvConfig(process.cwd());

// Migrations live in ./drizzle and are made with `npm run db:generate`.
// With DATABASE_URL (or DATABASE_MIGRATION_URL) set, drizzle-kit commands
// such as `db:studio` talk to that Postgres server. Without it, they open
// the local PGlite folder, which `npm run dev` must not have open.
const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["maps_enhancement_suite"],
  migrations: { schema: "maps_enhancement_suite", table: "__drizzle_migrations" },
  ...(url
    ? { dbCredentials: { url } }
    : { driver: "pglite", dbCredentials: { url: process.env.PGLITE_DIR || "./data/pglite" } }),
});
