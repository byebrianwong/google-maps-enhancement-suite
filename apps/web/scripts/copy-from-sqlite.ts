// Copies your places from the old SQLite database (apps/web/data/app.db)
// into the Postgres database the app uses now.
//
//   npm run db:copy-from-sqlite -- --from ./data/app.db          # dry run: counts only
//   npm run db:copy-from-sqlite -- --from ./data/app.db --yes    # copy
//
// The target is chosen like the app chooses it: DATABASE_MIGRATION_URL or
// DATABASE_URL (the Supabase database), or the local PGlite folder when
// neither is set. Run `npm run db:setup` against the target first, so its
// tables exist.
//
// It refuses to write if the target already has places, so it can't mix two
// sets of data. The starter types that setup adds are replaced by yours.
// Travel times are not copied (they are a cache and come back on their
// own), nor is the old extension token: connect the extension again.
// Everything is written in one transaction, so a failure changes nothing.
import { existsSync } from "node:fs";
import { createClient } from "@libsql/client";
import { count } from "drizzle-orm";
import {
  criteria,
  extensionTokens,
  origins,
  placeTypeTags,
  placeTypes,
  places,
  ratings,
  settings,
  travelTimes,
  visits,
} from "../src/db/schema";
import { openDb } from "./open-db";

type Row = Record<string, unknown>;

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

// SQLite kept times as milliseconds and true/false as 1/0.
const date = (v: unknown) => (v == null ? null : new Date(Number(v)));
const bool = (v: unknown) => Number(v) === 1;
const num = (v: unknown) => Number(v);
const str = (v: unknown) => (v == null ? null : String(v));

async function main() {
  const from = arg("--from") ?? "./data/app.db";
  const write = process.argv.includes("--yes");
  if (!existsSync(from)) throw new Error(`No SQLite database at ${from}. Pass --from <path to app.db>.`);

  const sqlite = createClient({ url: `file:${from}` });
  const read = async (table: string) => (await sqlite.execute(`select * from ${table}`)).rows as unknown as Row[];
  const src = {
    placeTypes: await read("place_types"),
    criteria: await read("criteria"),
    places: await read("places"),
    placeTypeTags: await read("place_type_tags"),
    ratings: await read("ratings"),
    visits: await read("visits"),
    origins: await read("origins"),
    // The old extension token is left behind; tokens are hashed now.
    settings: (await read("settings")).filter((r) => r.key !== "extensionToken"),
  };
  sqlite.close();

  console.log(`From ${from}:`);
  for (const [name, rows] of Object.entries(src)) console.log(`  ${name}: ${rows.length}`);

  const target = openDb();
  try {
    const { db } = target;
    console.log(`To ${target.kind === "postgres" ? `Postgres at ${target.where}` : `PGlite at ${target.where}`}.`);
    const [{ n }] = await db.select({ n: count() }).from(places);
    if (n > 0) throw new Error(`The target already has ${n} places. Nothing was copied.`);
    if (!write) {
      console.log("Dry run. Add --yes to copy.");
      return;
    }

    await db.transaction(async (tx) => {
      // Rows that setup added: the starter types, their criteria, default
      // settings. Yours replace them.
      await tx.delete(travelTimes);
      await tx.delete(ratings);
      await tx.delete(visits);
      await tx.delete(placeTypeTags);
      await tx.delete(criteria);
      await tx.delete(placeTypes);
      await tx.delete(origins);
      await tx.delete(settings);

      const insert = async <T>(table: Parameters<typeof tx.insert>[0], rows: T[]) => {
        // Postgres takes at most 65535 parameters per statement.
        for (let i = 0; i < rows.length; i += 500) await tx.insert(table).values(rows.slice(i, i + 500) as never);
      };
      await insert(
        placeTypes,
        src.placeTypes.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          emoji: String(r.emoji),
          color: String(r.color),
          sort: num(r.sort ?? 0),
          googleListName: str(r.google_list_name),
          noteShowsRatings: r.note_shows_ratings == null ? true : bool(r.note_shows_ratings),
        })),
      );
      await insert(
        criteria,
        src.criteria.map((r) => ({
          id: String(r.id),
          typeId: String(r.type_id),
          label: String(r.label),
          lowLabel: String(r.low_label),
          highLabel: String(r.high_label),
          weight: num(r.weight ?? 1),
          sort: num(r.sort ?? 0),
        })),
      );
      await insert(
        places,
        src.places.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          lat: num(r.lat),
          lng: num(r.lng),
          address: str(r.address),
          notes: str(r.notes),
          source: String(r.source ?? "manual"),
          osmId: str(r.osm_id),
          googleFid: str(r.google_fid),
          googleName: str(r.google_name),
          googlePlaceId: str(r.google_place_id),
          createdAt: date(r.created_at) ?? new Date(),
          updatedAt: date(r.updated_at) ?? new Date(),
        })),
      );
      await insert(
        placeTypeTags,
        src.placeTypeTags.map((r) => ({ placeId: String(r.place_id), typeId: String(r.type_id) })),
      );
      await insert(
        ratings,
        src.ratings.map((r) => ({
          placeId: String(r.place_id),
          criterionId: String(r.criterion_id),
          value: num(r.value),
          updatedAt: date(r.updated_at) ?? new Date(),
        })),
      );
      await insert(
        visits,
        src.visits.map((r) => ({
          id: String(r.id),
          placeId: String(r.place_id),
          typeId: str(r.type_id),
          visitedAt: date(r.visited_at)!,
          rating: r.rating == null ? null : num(r.rating),
          note: str(r.note),
        })),
      );
      await insert(
        origins,
        src.origins.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          emoji: String(r.emoji ?? "🏠"),
          lat: num(r.lat),
          lng: num(r.lng),
          isDefault: bool(r.is_default),
          sort: num(r.sort ?? 0),
        })),
      );
      await insert(
        settings,
        src.settings.map((r) => ({ key: String(r.key), value: String(r.value) })),
      );
    });

    const [{ copied }] = await db.select({ copied: count() }).from(places);
    const [{ tokens }] = await db.select({ tokens: count() }).from(extensionTokens);
    console.log(`Copied. The target now has ${copied} places.`);
    if (tokens === 0) console.log("Connect the extension again: click its icon and press Connect.");
  } finally {
    await target.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
