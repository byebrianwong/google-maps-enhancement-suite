import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ExtPlaceResponse, ExtPlacesResponse } from "@repo/core";
import { db } from "@/db";
import { placeTypeTags, places } from "@/db/schema";
import { checkExtensionAuth, toExtPlace, toExtType } from "@/lib/extension";
import { getPlaces, getTypes } from "@/lib/queries";

// GET: every place with its scores, for the extension to match and annotate.
export async function GET(req: Request) {
  const denied = await checkExtensionAuth(req);
  if (denied) return denied;
  const types = await getTypes();
  const all = await getPlaces(types);
  const body: ExtPlacesResponse = { types: types.map(toExtType), places: all.map(toExtPlace) };
  return Response.json(body);
}

const createBody = z.object({
  name: z.string().trim().min(1).max(120),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  typeIds: z.array(z.string()).min(1),
  googleFid: z.string().max(80).nullable(),
  googlePlaceId: z.string().max(200).nullable().optional(),
});

// Any number works, as long as nothing else in the database locks on it.
const ADD_PLACE_LOCK = 7_210_341;

// POST: add a place you found in Google Maps, already linked to it.
//
// A Google place is stored only once. If the app has it already, that place
// gets the chosen types and is sent back, with status 200 instead of 201.
// The extension can ask twice: its list of places may be out of date, or
// the same place may be open in two tabs.
export async function POST(req: Request) {
  const denied = await checkExtensionAuth(req);
  if (denied) return denied;
  const parsed = createBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request", issues: parsed.error.issues }, { status: 400 });
  const input = parsed.data;

  const { id, created } = await db.transaction(async (tx) => {
    // Two requests at the same moment would both find nothing and both add
    // the place. The lock makes the second wait until the first is stored.
    // It is let go when the transaction ends.
    await tx.execute(sql`select pg_advisory_xact_lock(${ADD_PLACE_LOCK}::bigint)`);

    // The same feature id, or else a place that only has the Places id so
    // far (from an import), which now gets its feature id too.
    const [byFid] = input.googleFid
      ? await tx.select({ id: places.id }).from(places).where(eq(places.googleFid, input.googleFid)).limit(1)
      : [];
    const [byPlaceId] =
      !byFid && input.googlePlaceId
        ? await tx
            .select({ id: places.id })
            .from(places)
            .where(and(eq(places.googlePlaceId, input.googlePlaceId), isNull(places.googleFid)))
            .limit(1)
        : [];
    if (byPlaceId && input.googleFid) {
      await tx
        .update(places)
        .set({ googleFid: input.googleFid, googleName: input.name, updatedAt: new Date() })
        .where(eq(places.id, byPlaceId.id));
    }

    const existing = byFid ?? byPlaceId;
    const placeId = existing?.id ?? crypto.randomUUID();
    if (!existing) {
      await tx.insert(places).values({
        id: placeId,
        name: input.name,
        lat: input.lat,
        lng: input.lng,
        source: "google",
        googleFid: input.googleFid,
        googleName: input.name,
        googlePlaceId: input.googlePlaceId ?? null,
      });
    }
    await tx
      .insert(placeTypeTags)
      .values(input.typeIds.map((typeId) => ({ placeId, typeId })))
      .onConflictDoNothing();
    return { id: placeId, created: !existing };
  });
  revalidatePath("/");
  revalidatePath("/places");
  revalidatePath(`/places/${id}`);

  const types = await getTypes();
  const place = (await getPlaces(types)).find((p) => p.id === id)!;
  const body: ExtPlaceResponse = { place: toExtPlace(place) };
  return Response.json(body, { status: created ? 201 : 200 });
}
