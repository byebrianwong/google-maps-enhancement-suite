import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bestCandidate,
  cleanExtracted,
  findDuplicates,
  importNote,
  lookupQuery,
  parsePlaceLines,
  type ExtractedPlace,
} from "./importing";

const ex = (name: string, area: string | null = null, note: string | null = null, link: string | null = null): ExtractedPlace => ({
  name, area, note, link,
});

test("parsePlaceLines takes out list markers, emoji bullets and hashtags", () => {
  const text = [
    "Best coffee in Tokyo ☕️ save this!",
    "",
    "1. Fuglen Tokyo - Shibuya",
    "2) Onibus Coffee (Nakameguro)",
    "📍 Glitch Coffee & Roasters — Jimbocho",
    "• Koffee Mameya: tiny standing bar, ask for the omakase",
    "#tokyocoffee #coffeelover",
    "@someaccount",
    "Link in bio",
    "https://www.instagram.com/p/abc123/",
  ].join("\n");
  const items = parsePlaceLines(text);
  assert.deepEqual(
    items.map((i) => [i.name, i.area, i.note]),
    [
      ["Best coffee in Tokyo ☕️ save this!", null, null],
      ["Fuglen Tokyo", "Shibuya", null],
      ["Onibus Coffee", "Nakameguro", null],
      ["Glitch Coffee & Roasters", "Jimbocho", null],
      ["Koffee Mameya", null, "tiny standing bar, ask for the omakase"],
    ],
  );
});

test("parsePlaceLines keeps a link that is on the same line", () => {
  const [item] = parsePlaceLines("Tartine Bakery https://tartinebakery.com");
  assert.equal(item.name, "Tartine Bakery");
  assert.equal(item.link, "https://tartinebakery.com");
});

test("parsePlaceLines reads a long right side as a note, not an area", () => {
  const [item] = parsePlaceLines("Dolores Park - huge lawn with a view of the whole city");
  assert.equal(item.name, "Dolores Park");
  assert.equal(item.area, null);
  assert.equal(item.note, "huge lawn with a view of the whole city");
});

test("parsePlaceLines skips lines with no letters", () => {
  assert.deepEqual(parsePlaceLines("---\n🔥🔥🔥\n123\n"), []);
});

test("cleanExtracted drops empty names, trims and merges repeats", () => {
  const items = cleanExtracted([
    ex("  Fuglen  Tokyo ", "Shibuya"),
    ex(""),
    ex("fuglen tokyo", "shibuya", "great espresso", "https://fuglen.com"),
    ex("Fuglen Tokyo", "Asakusa"),
  ]);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], ex("Fuglen Tokyo", "Shibuya", "great espresso", "https://fuglen.com"));
  assert.equal(items[1].area, "Asakusa");
});

test("cleanExtracted keeps only http links", () => {
  const [a, b] = cleanExtracted([ex("A", null, null, "javascript:alert(1)"), ex("B", null, null, "see https://b.example/x here")]);
  assert.equal(a.link, null);
  assert.equal(b.link, "https://b.example/x");
});

test("cleanExtracted clips very long text", () => {
  const [item] = cleanExtracted([ex("x".repeat(300), null, "y".repeat(900))]);
  assert.equal(item.name.length, 120);
  assert.ok(item.name.endsWith("…"));
  assert.equal(item.note!.length, 500);
});

test("lookupQuery adds the area when there is one", () => {
  assert.equal(lookupQuery(ex("Fuglen Tokyo", "Shibuya")), "Fuglen Tokyo, Shibuya");
  assert.equal(lookupQuery(ex("Fuglen Tokyo")), "Fuglen Tokyo");
});

test("bestCandidate keeps the service's first result unless a later name is clearly closer", () => {
  assert.deepEqual(bestCandidate("Fuglen Tokyo", [{ name: "Fuglen Tokyo" }, { name: "Fuglen Asakusa" }]), { index: 0, confident: true });
  assert.deepEqual(
    bestCandidate("Onibus Coffee", [{ name: "Nakameguro Station" }, { name: "ONIBUS COFFEE Nakameguro" }]),
    { index: 1, confident: true },
  );
});

test("bestCandidate says when no result looks like the name", () => {
  assert.deepEqual(bestCandidate("Koffee Mameya", [{ name: "Omotesando Station" }]), { index: 0, confident: false });
  assert.equal(bestCandidate("Koffee Mameya", []), null);
});

test("findDuplicates matches the same Google id anywhere, or a similar name nearby", () => {
  const saved = [
    { id: "a", name: "Dolores Park", lat: 37.7596, lng: -122.4269, googlePlaceId: null },
    { id: "b", name: "Golden Gate Park", lat: 37.7694, lng: -122.4862, googlePlaceId: "ChIJggp" },
    { id: "c", name: "Dolores Park", lat: 40.7, lng: -74.0, googlePlaceId: null }, // far away
  ];
  assert.deepEqual(
    findDuplicates({ name: "Mission Dolores Park", lat: 37.7602, lng: -122.4268, googlePlaceId: null }, saved).map((p) => p.id),
    ["a"],
  );
  // The id matches even though the pin is far off and the name differs.
  assert.deepEqual(
    findDuplicates({ name: "GG Park", lat: 37.0, lng: -122.0, googlePlaceId: "ChIJggp" }, saved).map((p) => p.id),
    ["b"],
  );
  assert.deepEqual(findDuplicates({ name: "Tartine", lat: 37.76, lng: -122.42, googlePlaceId: null }, saved), []);
});

test("importNote joins the note and the link", () => {
  assert.equal(importNote(ex("A", null, "best ramen", "https://x.example")), "best ramen\nhttps://x.example");
  assert.equal(importNote(ex("A")), null);
});
