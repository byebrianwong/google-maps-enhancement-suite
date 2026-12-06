// The page side of "add missing places" (the run itself is in add-run.ts):
// reading which places a list has, saving one place to the list from its
// own page, and checking the list afterwards.
//
// How Google's pages are read and clicked is in list-page.ts.

import { parseGoogleMapsUrl, sameName, type ExtPlacesResponse, type GooglePlaceRef } from "@repo/core";
import { planFor } from "./add-run";
import { findListPanel, loadWholeList, saveToList, waitFor, waitForPlacePage, type ListPanel } from "./list-page";
import type { AddOutcome, AddPlan, AddSummary } from "./messages";

// The places the list shows, and from them which of the type's places to
// add. If the list shows no places (a new, empty list), every place with a
// Google id is opened, and Google's Save menu tells which are in it.
export async function planFromList(
  panel: ListPanel,
  data: ExtPlacesResponse,
  typeId: string,
  stop: () => boolean,
): Promise<AddPlan> {
  const items = await loadWholeList(panel, stop);
  if (items.length === 0) return planFor(data, typeId, null);
  const entries = items.map((item) => ({ name: item.name, fid: item.href ? parseGoogleMapsUrl(item.href)?.fid ?? null : null }));
  return planFor(data, typeId, entries);
}

// The list called `title`, once it has loaded.
export function waitForList(title: string, ms: number): Promise<ListPanel | null> {
  return waitFor(() => {
    const panel = findListPanel();
    return panel && sameName(panel.title, title) ? panel : null;
  }, ms);
}

// Saves the place whose page is opening to the list. The page comes from a
// search (see placePageUrl in @repo/core), so when the app has the place's
// feature id, the page must show that id before anything is pressed.
export async function addOpenPlace(
  listTitle: string,
  create: boolean,
  fid: string | null,
): Promise<{ outcome: AddOutcome; ref: GooglePlaceRef | null }> {
  const page = await waitForPlacePage(20_000);
  if (!page) {
    return {
      outcome: { kind: "problem", reason: "searching Google Maps for it didn't open its page (maybe it showed a list of results)", page: true },
      ref: null,
    };
  }
  if (fid && page.ref.fid !== fid) {
    return {
      outcome: { kind: "problem", reason: `searching Google Maps for it opened a different place ("${page.ref.name}"), so it was left alone`, page: true },
      ref: null,
    };
  }
  const result = await saveToList(page.panel, listTitle, create);
  if (typeof result === "object") {
    return { outcome: { kind: "problem", reason: result.problem, page: true, noList: result.noList }, ref: page.ref };
  }
  return { outcome: { kind: result, googleName: page.ref.name }, ref: page.ref };
}

// The added places that the list doesn't show, after the run. Null if the
// list didn't load.
export async function addedButNotShown(summary: AddSummary): Promise<string[] | null> {
  const panel = await waitForList(summary.list, 20_000);
  if (!panel) return null;
  const items = await loadWholeList(panel, () => false);
  return summary.added
    .filter((a) => !items.some((item) => sameName(item.name, a.name) || (!!a.googleName && sameName(item.name, a.googleName))))
    .map((a) => a.name);
}
