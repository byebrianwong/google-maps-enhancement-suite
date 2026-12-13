import type { Metadata } from "next";
import { ImportPlaces } from "@/components/ImportPlaces";
import { requireUser } from "@/lib/auth";
import { claudeConfigured, MAX_IMPORT_CHARS } from "@/lib/importing/extract";
import { lookupProvider } from "@/lib/importing/lookup";
import { getOrigins, getPlaces, getTypes } from "@/lib/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import places" };

export default async function ImportPage() {
  await requireUser("/places/import");
  const [types, origins] = await Promise.all([getTypes(), getOrigins()]);
  const places = await getPlaces(types);
  const home = origins.find((o) => o.isDefault) ?? origins[0] ?? null;
  return (
    <ImportPlaces
      types={types.map((t) => ({ id: t.id, name: t.name, emoji: t.emoji, color: t.color }))}
      saved={places.map((p) => ({ id: p.id, name: p.name, lat: p.lat, lng: p.lng, googlePlaceId: p.googlePlaceId }))}
      home={home ? { lat: home.lat, lng: home.lng } : null}
      extractor={claudeConfigured() ? "claude" : "lines"}
      provider={lookupProvider()}
      maxChars={MAX_IMPORT_CHARS}
    />
  );
}
