import { haversineMeters } from "./geo";
import { LIKELY_MAX_METERS, LIKELY_MIN_SIMILARITY, nameSimilarity, normalizeName } from "./match";

// Importing a list of places from pasted text, such as a list copied from
// an Instagram post. The web app turns the text into ExtractedPlace items
// (with Claude, or with parsePlaceLines when no key is set), looks each one
// up, and shows the matches for review before anything is saved.

// One place found in the text.
export type ExtractedPlace = {
  name: string;
  area: string | null; // city, neighbourhood or country, if the text says
  note: string | null; // what the text says about it, e.g. "best ramen"
  link: string | null; // a link given for it, e.g. the post or its website
};

// A place the lookup service returned for an ExtractedPlace.
export type LookupCandidate = {
  key: string; // unique within one lookup
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  source: "google" | "photon";
  googlePlaceId: string | null; // Places API id ("ChIJ..."), Google results only
  osmId: string | null; // OpenStreetMap id, Photon results only
};

export const MAX_NAME_LENGTH = 120;
export const MAX_NOTE_LENGTH = 500;

const URL_RE = /https?:\/\/[^\s<>()"']+/gi;

function clip(s: string | null | undefined, max: number): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

// Tidies places from either extractor: trims text, drops items without a
// name, keeps only http(s) links, and merges repeats of the same name and
// area into one item.
export function cleanExtracted(items: ExtractedPlace[]): ExtractedPlace[] {
  const out: ExtractedPlace[] = [];
  const byKey = new Map<string, ExtractedPlace>();
  for (const raw of items) {
    const name = clip(raw.name, MAX_NAME_LENGTH);
    if (!name) continue;
    const area = clip(raw.area, 80);
    const note = clip(raw.note, MAX_NOTE_LENGTH);
    const linkMatch = (raw.link ?? "").match(URL_RE);
    const link = linkMatch ? linkMatch[0] : null;
    const key = `${normalizeName(name)}|${normalizeName(area ?? "")}`;
    const seen = byKey.get(key);
    if (seen) {
      // Keep the first item, filling in what it was missing.
      seen.note ??= note;
      seen.link ??= link;
      continue;
    }
    const item = { name, area, note, link };
    byKey.set(key, item);
    out.push(item);
  }
  return out;
}

// Line starts that are list markers, not part of a name: "1.", "2)", "-",
// "•", "*", "#3", and emoji used as bullets.
const BULLET_RE = /^(?:[\s\-–—•*·>]+|#?\d+[.)\]:]?\s+|\p{Extended_Pictographic}[️‍\p{Extended_Pictographic}]*\s*)+/u;
// Lines that are hashtags, @mentions, or Instagram chrome only.
const NOISE_RE = /^(?:[#@][\p{L}\p{N}_.]+\s*)+$/u;
const NOISE_WORDS = /^(?:save (?:this|for later)|follow (?:for|me)|link in bio|share with|tag (?:a|someone)|comments?|likes?|reply|see translation|view all.*)$/i;
// "Name - City", "Name — City", "Name | City", "Name (City)". Not "Name in
// City": too many names contain "in" ("Pizza in the Park").
const AREA_SPLIT_RE = /^(.+?)\s+[-–—|]\s+(.+)$/;
const AREA_PAREN_RE = /^(.+?)\s*\(([^)]+)\)\s*$/;
// "Name: what it is" or "Name - what it is" when the right side is long.
const NOTE_SPLIT_RE = /^(.+?)\s*:\s+(.+)$/;

// The fallback extractor, used when no Anthropic key is set. Treats each
// line as one place, taking out list markers, emoji bullets, hashtags and
// links. "Name - City" and "Name (City)" give an area; "Name: note" gives a
// note. Messy captions need Claude; a plain list works fine with this.
export function parsePlaceLines(text: string): ExtractedPlace[] {
  const items: ExtractedPlace[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const links = rawLine.match(URL_RE);
    let line = rawLine.replace(URL_RE, " ").replace(BULLET_RE, "").trim();
    // Hashtags and mentions at the end of a line are not part of the name.
    line = line.replace(/(?:\s+[#@][\p{L}\p{N}_.]+)+\s*$/u, "").trim();
    if (!line || NOISE_RE.test(line) || NOISE_WORDS.test(line)) continue;
    // A line of only digits, punctuation or emoji is not a place.
    if (!/\p{L}/u.test(line)) continue;

    let name = line;
    let area: string | null = null;
    let note: string | null = null;

    const noteSplit = name.match(NOTE_SPLIT_RE);
    if (noteSplit) {
      name = noteSplit[1];
      note = noteSplit[2];
    }
    const paren = name.match(AREA_PAREN_RE);
    const split = name.match(AREA_SPLIT_RE);
    if (paren) {
      name = paren[1];
      area = paren[2];
    } else if (split) {
      // A long right side is a description, not a place name.
      if (split[2].split(/\s+/).length <= 4) {
        name = split[1];
        area = split[2];
      } else {
        name = split[1];
        note ??= split[2];
      }
    }
    items.push({ name, area, note, link: links?.[0] ?? null });
  }
  return cleanExtracted(items);
}

// What to search for: the name, plus the area when the text gave one.
export function lookupQuery(place: Pick<ExtractedPlace, "name" | "area">): string {
  return place.area ? `${place.name}, ${place.area}` : place.name;
}

// Which lookup result to pick for a place. The lookup service already ranks
// its results, so the first one wins unless a later one has a clearly
// closer name. `confident` is false when no result's name looks like the
// one in the text, so the review screen can flag the row.
export function bestCandidate(
  name: string,
  candidates: Pick<LookupCandidate, "name">[],
): { index: number; confident: boolean } | null {
  if (candidates.length === 0) return null;
  let best = 0;
  let bestSim = nameSimilarity(name, candidates[0].name);
  for (let i = 1; i < candidates.length; i++) {
    const sim = nameSimilarity(name, candidates[i].name);
    // Only beat an earlier result by a clear margin.
    if (sim > bestSim + 0.25) {
      best = i;
      bestSim = sim;
    }
  }
  return { index: best, confident: bestSim >= LIKELY_MIN_SIMILARITY };
}

export type SavedPlaceForImport = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  googlePlaceId: string | null;
};

// Saved places that look like the same place as a lookup result: the same
// Google place id, or a similar name within a couple of kilometres (the
// same test the extension uses to pair places). Closest first.
export function findDuplicates<T extends SavedPlaceForImport>(
  candidate: Pick<LookupCandidate, "name" | "lat" | "lng" | "googlePlaceId">,
  saved: T[],
): T[] {
  const hits: { place: T; meters: number }[] = [];
  for (const place of saved) {
    const meters = haversineMeters(candidate, place);
    if (candidate.googlePlaceId && place.googlePlaceId === candidate.googlePlaceId) {
      hits.push({ place, meters: -1 }); // an exact id match sorts first
    } else if (meters <= LIKELY_MAX_METERS && nameSimilarity(candidate.name, place.name) >= LIKELY_MIN_SIMILARITY) {
      hits.push({ place, meters });
    }
  }
  return hits.sort((a, b) => a.meters - b.meters).map((h) => h.place);
}

// The text saved in the place's notes: what the source said, and its link.
export function importNote(place: Pick<ExtractedPlace, "note" | "link">): string | null {
  const lines = [place.note, place.link].filter(Boolean);
  return lines.length > 0 ? lines.join("\n") : null;
}
