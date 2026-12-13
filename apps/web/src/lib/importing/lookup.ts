import "server-only";
import type { LatLng, LookupCandidate } from "@repo/core";
import { searchPlaces } from "@/lib/search/photon";

// Finds the real place for a name from an imported list.
//
// With GOOGLE_MAPS_API_KEY set this uses Google Places API Text Search
// (New). Its results carry Google's place id, which the Chrome extension
// needs to open the place in Google Maps and save it to a list. Enable
// "Places API (New)" on the key. Without a key it uses Photon
// (OpenStreetMap), which is free but has no Google id.

export type LookupProvider = "google" | "photon";

export function lookupProvider(): LookupProvider {
  return process.env.GOOGLE_MAPS_API_KEY ? "google" : "photon";
}

const RESULTS = 5;

// Only these fields are asked for. Location, name and address put the
// request in Google's "Text Search Pro" price tier; asking for more (rating,
// opening hours, photos) would move it to a dearer tier.
const FIELD_MASK = "places.id,places.displayName,places.formattedAddress,places.location";

async function googleTextSearch(query: string, apiKey: string, near?: LatLng): Promise<LookupCandidate[]> {
  const body: Record<string, unknown> = { textQuery: query, pageSize: RESULTS, languageCode: "en" };
  // Prefer results near home when the text gave no area. A bias, not a
  // limit: a query naming a far-off city still finds places there.
  if (near) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50000 } };
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELD_MASK },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Google Places ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as {
    places?: {
      id: string;
      displayName?: { text: string };
      formattedAddress?: string;
      location?: { latitude: number; longitude: number };
    }[];
  };
  return (json.places ?? [])
    .filter((p) => p.location)
    .map((p) => ({
      key: `g:${p.id}`,
      name: p.displayName?.text ?? query,
      address: p.formattedAddress ?? null,
      lat: p.location!.latitude,
      lng: p.location!.longitude,
      source: "google" as const,
      googlePlaceId: p.id,
      osmId: null,
    }));
}

async function photonSearch(query: string, near?: LatLng): Promise<LookupCandidate[]> {
  const results = await searchPlaces(query, near, RESULTS);
  return results.map((r) => ({
    key: `o:${r.osmId}`,
    name: r.name,
    address: r.detail || null,
    lat: r.lat,
    lng: r.lng,
    source: "photon" as const,
    googlePlaceId: null,
    osmId: r.osmId,
  }));
}

export async function lookupPlace(query: string, near?: LatLng): Promise<{ provider: LookupProvider; candidates: LookupCandidate[] }> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (apiKey) return { provider: "google", candidates: await googleTextSearch(query, apiKey, near) };
  return { provider: "photon", candidates: await photonSearch(query, near) };
}
