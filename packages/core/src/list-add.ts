import { fidToCid } from "./google";
import { sameName } from "./match";

// Adding a type's places to that type's saved list in Google Maps.
//
// Google has no API for saved lists, so the Chrome extension opens each
// place's page and uses the Save button there. This file decides which
// places need that and which address opens each one. The clicking is in
// the extension (apps/extension/src/list-page.ts).

// A place as the list page shows it: its name, and Google's feature id
// when the list links to the place.
export type ListEntry = { name: string; fid: string | null };

export type ListAddCandidate = {
  name: string;
  googleFid: string | null;
  googleName: string | null;
  googlePlaceId: string | null;
};

// An address that opens this place's own page in Google Maps, or null if
// the app has no Google id for it.
//
// It is always a search, never a direct link to the place. On real Google
// Maps (checked December 2026, signed in), a page opened straight at a
// place (maps?cid=, or a /maps/place/ address) shows a Save menu with only
// Google's five built-in lists, not the person's own. A search that lands
// on one place shows all of them.
//
// With a Places API id, the search uses Google's documented Maps URL, and
// the id picks the place. With only a feature id, the search is by name
// (Google's own name for it when known, which often has the street in
// it), and the extension checks the feature id on the page before saving.
export function placePageUrl(place: Pick<ListAddCandidate, "name" | "googleFid" | "googleName" | "googlePlaceId">): string | null {
  const search = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.googleName ?? place.name)}`;
  if (place.googlePlaceId) return `${search}&query_place_id=${encodeURIComponent(place.googlePlaceId)}`;
  if (place.googleFid && fidToCid(place.googleFid)) return search;
  return null;
}

// Whether the list already has this place. When both sides have Google's
// feature id, only the id counts: two places can share a name. Otherwise
// the list's name is compared with the name Google uses for the place
// (stored when it was linked) and with the name in the app.
export function listHasPlace(entries: ListEntry[], place: ListAddCandidate): boolean {
  return entries.some((e) => {
    if (e.fid && place.googleFid) return e.fid === place.googleFid;
    return (!!place.googleName && sameName(e.name, place.googleName)) || sameName(e.name, place.name);
  });
}

export type ListAddPlan<T> = {
  toAdd: { place: T; url: string }[]; // to open and save, in the order given
  inList: T[]; // already in the list
  noGoogleId: T[]; // can't be opened: the app has no Google id for them
};

// Sorts the places into those to add, those already in the list, and those
// that can't be opened. `entries` is null when the list hasn't been read:
// then every place with a Google id is opened, and Google's Save menu shows
// whether it is in the list already.
export function planListAdditions<T extends ListAddCandidate>(places: T[], entries: ListEntry[] | null): ListAddPlan<T> {
  const plan: ListAddPlan<T> = { toAdd: [], inList: [], noGoogleId: [] };
  for (const place of places) {
    if (entries && listHasPlace(entries, place)) {
      plan.inList.push(place);
      continue;
    }
    const url = placePageUrl(place);
    if (url) plan.toAdd.push({ place, url });
    else plan.noGoogleId.push(place);
  }
  return plan;
}
