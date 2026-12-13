"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { MAX_WEIGHT } from "@repo/core";
import { db } from "@/db";
import {
  criteria,
  origins,
  placeTypeTags,
  placeTypes,
  places,
  ratings,
  settings,
  travelTimes,
  visits,
} from "@/db/schema";

const id = () => crypto.randomUUID();

function revalidateAll(placeId?: string) {
  revalidatePath("/");
  revalidatePath("/places");
  revalidatePath("/settings");
  if (placeId) revalidatePath(`/places/${placeId}`);
}

// ---- Places ----------------------------------------------------------------

const placeInput = z.object({
  name: z.string().trim().min(1).max(120),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().max(200).optional().nullable(),
  typeIds: z.array(z.string()).min(1),
  source: z.enum(["manual", "photon", "overpass", "google"]).default("manual"),
  osmId: z.string().max(40).optional().nullable(),
});

export async function createPlace(raw: z.input<typeof placeInput>) {
  const input = placeInput.parse(raw);
  const placeId = id();
  await db.insert(places).values({
    id: placeId,
    name: input.name,
    lat: input.lat,
    lng: input.lng,
    address: input.address ?? null,
    source: input.source,
    osmId: input.osmId ?? null,
  });
  await db.insert(placeTypeTags).values(input.typeIds.map((typeId) => ({ placeId, typeId })));
  revalidateAll(placeId);
  return { id: placeId };
}

export async function createPlaceAndOpen(raw: z.input<typeof placeInput>) {
  const { id: placeId } = await createPlace(raw);
  redirect(`/places/${placeId}`);
}

export async function updatePlace(
  placeId: string,
  raw: { name?: string; notes?: string | null; address?: string | null; lat?: number; lng?: number },
) {
  const patch = z
    .object({
      name: z.string().trim().min(1).max(120).optional(),
      notes: z.string().max(5000).nullable().optional(),
      address: z.string().max(200).nullable().optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
    })
    .parse(raw);
  await db.update(places).set({ ...patch, updatedAt: new Date() }).where(eq(places.id, placeId));
  if (patch.lat != null || patch.lng != null) {
    // Location changed, so cached travel times are wrong.
    await db.delete(travelTimes).where(eq(travelTimes.placeId, placeId));
  }
  revalidateAll(placeId);
}

export async function setPlaceTypes(placeId: string, typeIds: string[]) {
  const ids = z.array(z.string()).min(1).parse(typeIds);
  await db.delete(placeTypeTags).where(eq(placeTypeTags.placeId, placeId));
  await db.insert(placeTypeTags).values(ids.map((typeId) => ({ placeId, typeId })));
  revalidateAll(placeId);
}

export async function deletePlace(placeId: string) {
  await db.delete(places).where(eq(places.id, placeId));
  revalidateAll();
  redirect("/places");
}

// ---- Ratings ---------------------------------------------------------------

export async function setRating(placeId: string, criterionId: string, value: number | null) {
  if (value == null) {
    await db
      .delete(ratings)
      .where(and(eq(ratings.placeId, placeId), eq(ratings.criterionId, criterionId)));
  } else {
    const v = z.number().int().min(1).max(5).parse(value);
    await db
      .insert(ratings)
      .values({ placeId, criterionId, value: v, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [ratings.placeId, ratings.criterionId],
        set: { value: v, updatedAt: new Date() },
      });
  }
  revalidateAll(placeId);
}

// ---- Visits ----------------------------------------------------------------

export async function logVisit(raw: {
  placeId: string;
  typeId?: string | null;
  visitedAt?: number; // epoch ms, defaults to now
  rating?: number | null;
  note?: string | null;
}) {
  const input = z
    .object({
      placeId: z.string(),
      typeId: z.string().nullable().optional(),
      visitedAt: z.number().optional(),
      rating: z.number().int().min(1).max(5).nullable().optional(),
      note: z.string().max(2000).nullable().optional(),
    })
    .parse(raw);
  await db.insert(visits).values({
    id: id(),
    placeId: input.placeId,
    typeId: input.typeId ?? null,
    visitedAt: new Date(input.visitedAt ?? Date.now()),
    rating: input.rating ?? null,
    note: input.note?.trim() || null,
  });
  revalidateAll(input.placeId);
}

export async function deleteVisit(visitId: string, placeId: string) {
  await db.delete(visits).where(eq(visits.id, visitId));
  revalidateAll(placeId);
}

// ---- Origins ---------------------------------------------------------------

const originInput = z.object({
  name: z.string().trim().min(1).max(60),
  emoji: z.string().trim().min(1).max(8).default("🏠"),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export async function createOrigin(raw: z.input<typeof originInput>) {
  const input = originInput.parse(raw);
  const existing = await db.select({ id: origins.id }).from(origins).limit(1);
  await db.insert(origins).values({ id: id(), ...input, isDefault: existing.length === 0 });
  revalidateAll();
}

export async function updateOrigin(originId: string, raw: Partial<z.input<typeof originInput>>) {
  const patch = originInput.partial().parse(raw);
  await db.update(origins).set(patch).where(eq(origins.id, originId));
  if (patch.lat != null || patch.lng != null) {
    await db.delete(travelTimes).where(eq(travelTimes.originId, originId));
  }
  revalidateAll();
}

export async function setDefaultOrigin(originId: string) {
  await db.update(origins).set({ isDefault: false });
  await db.update(origins).set({ isDefault: true }).where(eq(origins.id, originId));
  revalidateAll();
}

export async function deleteOrigin(originId: string) {
  await db.delete(origins).where(eq(origins.id, originId));
  const rest = await db.select().from(origins).limit(1);
  if (rest.length > 0 && !rest[0].isDefault) {
    await db.update(origins).set({ isDefault: true }).where(eq(origins.id, rest[0].id));
  }
  revalidateAll();
}

// ---- Settings --------------------------------------------------------------

export async function saveSettings(raw: {
  defaultMode?: string;
  defaultBudgetMinutes?: number;
  minStayMinutes?: number;
}) {
  const input = z
    .object({
      defaultMode: z.enum(["drive", "walk", "bike"]).optional(),
      defaultBudgetMinutes: z.number().int().min(15).max(480).optional(),
      minStayMinutes: z.number().int().min(5).max(240).optional(),
    })
    .parse(raw);
  for (const [key, value] of Object.entries(input)) {
    if (value == null) continue;
    await db
      .insert(settings)
      .values({ key, value: String(value) })
      .onConflictDoUpdate({ target: settings.key, set: { value: String(value) } });
  }
  revalidateAll();
}

export async function clearTravelCache() {
  await db.delete(travelTimes);
  revalidateAll();
}

// ---- Place types and criteria ---------------------------------------------

const typeFields = z.object({
  name: z.string().trim().min(1).max(40),
  emoji: z.string().trim().min(1).max(8),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

// Adds a type with no criteria and returns its id, a slug of its name.
// `run` is the database or an open transaction.
async function insertPlaceType(input: z.infer<typeof typeFields>, run: Pick<typeof db, "select" | "insert"> = db): Promise<string> {
  const base =
    input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || id().slice(0, 8);
  const existing = await run.select({ id: placeTypes.id }).from(placeTypes);
  const taken = new Set(existing.map((t) => t.id));
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  await run.insert(placeTypes).values({ id: slug, ...input, sort: existing.length });
  return slug;
}

// Makes the type and opens its editor, where its criteria are added.
export async function createPlaceType(raw: { name: string; emoji: string; color: string }) {
  const slug = await insertPlaceType(typeFields.parse(raw));
  revalidateAll();
  redirect(`/settings/types/${slug}`);
}

const typeInput = typeFields.extend({
  googleListName: z.string().trim().max(80).nullable(),
  noteShowsRatings: z.boolean(),
  // In display order. A criterion without an id is new. An existing
  // criterion left out of the list is deleted, with its ratings.
  criteria: z
    .array(
      z.object({
        id: z.string().optional(),
        label: z.string().trim().min(1).max(60),
        lowLabel: z.string().trim().max(60),
        highLabel: z.string().trim().max(60),
        weight: z.number().min(0).max(MAX_WEIGHT),
      }),
    )
    .max(40),
});

export type TypeInput = z.input<typeof typeInput>;

// Saves everything the type editor shows, in one transaction.
export async function saveType(typeId: string, raw: TypeInput) {
  const input = typeInput.parse(raw);
  const [type] = await db.select({ id: placeTypes.id }).from(placeTypes).where(eq(placeTypes.id, typeId));
  if (!type) throw new Error("This type no longer exists.");
  const existing = await db.select({ id: criteria.id }).from(criteria).where(eq(criteria.typeId, typeId));
  const existingIds = new Set(existing.map((c) => c.id));
  for (const c of input.criteria) {
    if (c.id && !existingIds.has(c.id)) throw new Error(`Criterion ${c.id} does not belong to this type.`);
  }
  const kept = new Set(input.criteria.flatMap((c) => (c.id ? [c.id] : [])));
  const removed = [...existingIds].filter((cid) => !kept.has(cid));

  await db.transaction(async (tx) => {
    await tx
      .update(placeTypes)
      .set({
        name: input.name,
        emoji: input.emoji,
        color: input.color,
        googleListName: input.googleListName || null,
        noteShowsRatings: input.noteShowsRatings,
      })
      .where(eq(placeTypes.id, typeId));
    if (removed.length > 0) {
      // Ratings would also go by the foreign key, but only where SQLite
      // enforces foreign keys, so delete them by hand.
      await tx.delete(ratings).where(inArray(ratings.criterionId, removed));
      await tx.delete(criteria).where(inArray(criteria.id, removed));
    }
    for (const [sort, c] of input.criteria.entries()) {
      const values = { label: c.label, lowLabel: c.lowLabel, highLabel: c.highLabel, weight: c.weight, sort };
      if (c.id) await tx.update(criteria).set(values).where(eq(criteria.id, c.id));
      else await tx.insert(criteria).values({ id: `${typeId}-${id().slice(0, 8)}`, typeId, ...values });
    }
  });
  // Scores change on every page that shows them.
  revalidatePath("/", "layout");
}

export async function deletePlaceType(typeId: string) {
  await db.delete(placeTypes).where(eq(placeTypes.id, typeId));
  revalidatePath("/", "layout");
  redirect("/settings");
}

// ---- Importing a list ------------------------------------------------------

const importInput = z.object({
  // Which type the imported places get: one that exists, or a new one.
  type: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("existing"), typeId: z.string().min(1) }),
    typeFields.extend({ kind: z.literal("new") }),
  ]),
  rows: z
    .array(
      z.discriminatedUnion("kind", [
        // A place to add.
        z.object({
          kind: z.literal("new"),
          name: z.string().trim().min(1).max(120),
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
          address: z.string().trim().max(200).nullable(),
          source: z.enum(["google", "photon", "manual"]),
          googlePlaceId: z.string().max(300).nullable(),
          osmId: z.string().max(40).nullable(),
          notes: z.string().max(5000).nullable(),
        }),
        // A place already saved: it only gets the type, and the note if it
        // had none.
        z.object({
          kind: z.literal("existing"),
          placeId: z.string().min(1),
          notes: z.string().max(5000).nullable(),
        }),
      ]),
    )
    .min(1)
    .max(500),
});

export type ImportInput = z.input<typeof importInput>;

// Saves the rows accepted on the import page, all in one transaction.
export async function importPlaces(raw: ImportInput): Promise<{ typeId: string; created: number; tagged: number }> {
  const input = importInput.parse(raw);
  const newType = input.type.kind === "new" ? input.type : null;
  let typeId = input.type.kind === "existing" ? input.type.typeId : "";
  if (!newType) {
    const [t] = await db.select({ id: placeTypes.id }).from(placeTypes).where(eq(placeTypes.id, typeId));
    if (!t) throw new Error("That type no longer exists.");
  }

  const existingIds = input.rows.flatMap((r) => (r.kind === "existing" ? [r.placeId] : []));
  const found = existingIds.length
    ? await db.select({ id: places.id, notes: places.notes }).from(places).where(inArray(places.id, existingIds))
    : [];
  const notesById = new Map(found.map((p) => [p.id, p.notes]));

  let created = 0;
  let tagged = 0;
  await db.transaction(async (tx) => {
    if (newType) typeId = await insertPlaceType({ name: newType.name, emoji: newType.emoji, color: newType.color }, tx);
    for (const row of input.rows) {
      if (row.kind === "new") {
        const placeId = id();
        await tx.insert(places).values({
          id: placeId,
          name: row.name,
          lat: row.lat,
          lng: row.lng,
          address: row.address,
          notes: row.notes,
          source: row.source,
          osmId: row.osmId,
          googlePlaceId: row.googlePlaceId,
        });
        await tx.insert(placeTypeTags).values({ placeId, typeId });
        created++;
      } else {
        if (!notesById.has(row.placeId)) continue; // deleted since the page loaded
        await tx.insert(placeTypeTags).values({ placeId: row.placeId, typeId }).onConflictDoNothing();
        if (row.notes && !notesById.get(row.placeId)) {
          await tx.update(places).set({ notes: row.notes, updatedAt: new Date() }).where(eq(places.id, row.placeId));
        }
        tagged++;
      }
    }
  });
  revalidatePath("/", "layout");
  return { typeId, created, tagged };
}

// ---- Google Maps link and the Chrome extension ------------------------------

export async function unlinkGoogle(placeId: string) {
  await db
    .update(places)
    .set({ googleFid: null, googleName: null, googlePlaceId: null, updatedAt: new Date() })
    .where(eq(places.id, placeId));
  revalidateAll(placeId);
}

export async function resetExtensionToken() {
  const { regenerateExtensionToken } = await import("./extension");
  await regenerateExtensionToken();
  revalidatePath("/settings");
}
