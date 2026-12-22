import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

// Every table lives in its own Postgres schema, "maps_enhancement_suite".
// The hosted database is a Supabase project shared with other apps, and the
// schema keeps this app's tables apart from theirs. Locally the same schema is used
// in PGlite, so there is one set of migrations.
export const appSchema = pgSchema("maps_enhancement_suite");

// Row-level security is turned on for every table, with no policies. The app
// reaches the database as the table owner, which RLS does not limit. Supabase's
// public API roles (anon, authenticated) get no rows, even if someone exposes
// this schema to the Data API later.
const table = appSchema.table;

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

// A kind of place, e.g. "Dog park" or "Baby park". Each type owns its own
// rating criteria. Adding a new type is a data change, not a code change.
export const placeTypes = table("place_types", {
  id: text("id").primaryKey(), // slug, e.g. "dog"
  name: text("name").notNull(),
  emoji: text("emoji").notNull(),
  color: text("color").notNull(), // hex, used for map markers
  sort: integer("sort").notNull().default(0),
  // The matching list in Google Maps, e.g. "Dog parks". Only a label: the
  // extension shows it so you can pick which list you are filling notes in.
  googleListName: text("google_list_name"),
  // Whether a note for this type's list shows each rating below the score.
  noteShowsRatings: boolean("note_shows_ratings").notNull().default(true),
}).enableRLS();

// One thing you rate about a place, scoped to a type. Rated 1 to 5.
export const criteria = table("criteria", {
  id: text("id").primaryKey(),
  typeId: text("type_id")
    .notNull()
    .references(() => placeTypes.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  lowLabel: text("low_label").notNull(), // what a 1 means
  highLabel: text("high_label").notNull(), // what a 5 means
  // How much this counts in the type's overall score. 0 means it is rated
  // and shown but left out of the score. See scoreForType in @repo/core.
  weight: doublePrecision("weight").notNull().default(1),
  sort: integer("sort").notNull().default(0),
}, (t) => [index("criteria_type_id_idx").on(t.typeId)]).enableRLS();

export const places = table("places", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  address: text("address"),
  notes: text("notes"),
  source: text("source").notNull().default("manual"), // manual | photon | overpass | google
  osmId: text("osm_id"),
  // The matching place in Google Maps, set by the Chrome extension.
  // googleFid is Google's feature id ("0x...:0x..."); see @repo/core google.ts.
  googleFid: text("google_fid"),
  googleName: text("google_name"),
  googlePlaceId: text("google_place_id"), // Places API id ("ChIJ..."), when known
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

// Which types apply to a place. A park can be both a dog park and a baby park.
export const placeTypeTags = table(
  "place_type_tags",
  {
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    typeId: text("type_id")
      .notNull()
      .references(() => placeTypes.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.placeId, t.typeId] }), index("place_type_tags_type_id_idx").on(t.typeId)],
).enableRLS();

// Current rating for one criterion on one place.
export const ratings = table(
  "ratings",
  {
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    criterionId: text("criterion_id")
      .notNull()
      .references(() => criteria.id, { onDelete: "cascade" }),
    value: integer("value").notNull(), // 1..5
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.placeId, t.criterionId] }), index("ratings_criterion_id_idx").on(t.criterionId)],
).enableRLS();

export const visits = table("visits", {
  id: text("id").primaryKey(),
  placeId: text("place_id")
    .notNull()
    .references(() => places.id, { onDelete: "cascade" }),
  typeId: text("type_id").references(() => placeTypes.id, {
    onDelete: "set null",
  }), // what you went for, if you said
  visitedAt: timestamp("visited_at", { withTimezone: true }).notNull(),
  rating: integer("rating"), // optional 1..5 "how was it today"
  note: text("note"),
}, (t) => [index("visits_place_id_idx").on(t.placeId), index("visits_type_id_idx").on(t.typeId)]).enableRLS();

// Where trips start from. "Home" is the default.
export const origins = table("origins", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  emoji: text("emoji").notNull().default("🏠"),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  sort: integer("sort").notNull().default(0),
}).enableRLS();

// Cached one-way travel time from an origin to a place for a travel mode.
export const travelTimes = table(
  "travel_times",
  {
    originId: text("origin_id")
      .notNull()
      .references(() => origins.id, { onDelete: "cascade" }),
    placeId: text("place_id")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(), // drive | walk | bike
    seconds: integer("seconds").notNull(),
    meters: integer("meters").notNull(),
    provider: text("provider").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.originId, t.placeId, t.mode] }), index("travel_times_place_id_idx").on(t.placeId)],
).enableRLS();

export const settings = table("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
}).enableRLS();

// Tokens the Chrome extension sends to /api/ext/*. One per browser that was
// connected, so each can be revoked on its own. Only a SHA-256 hash of the
// token is stored; the token itself is shown once, when it is made.
export const extensionTokens = table("extension_tokens", {
  id: text("id").primaryKey(),
  email: text("email").notNull(), // who made it; it stops working if they lose access
  label: text("label").notNull(), // e.g. "Chrome, connected Dec 6"
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
}).enableRLS();

export type PlaceType = typeof placeTypes.$inferSelect;
export type Criterion = typeof criteria.$inferSelect;
export type Place = typeof places.$inferSelect;
export type Rating = typeof ratings.$inferSelect;
export type Visit = typeof visits.$inferSelect;
export type Origin = typeof origins.$inferSelect;
export type TravelTime = typeof travelTimes.$inferSelect;
export type ExtensionToken = typeof extensionTokens.$inferSelect;
