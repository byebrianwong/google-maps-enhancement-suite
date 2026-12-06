import assert from "node:assert/strict";
import { test } from "node:test";
import { listHasPlace, placePageUrl, planListAdditions, type ListAddCandidate } from "./list-add";

const DOLORES_FID = "0x808f7e1779aa70a7:0xa618e4eff1228d60";

function place(name: string, extra: Partial<ListAddCandidate> = {}): ListAddCandidate {
  return { name, googleFid: null, googleName: null, googlePlaceId: null, ...extra };
}

test("a feature id opens the place by its cid", () => {
  assert.equal(placePageUrl(place("Dolores Park", { googleFid: DOLORES_FID })), "https://www.google.com/maps?cid=11968567728930983264");
});

test("a feature id wins over a Places id", () => {
  const url = placePageUrl(place("Dolores Park", { googleFid: DOLORES_FID, googlePlaceId: "ChIJabc" }));
  assert.ok(url?.includes("cid="));
});

test("a Places id alone uses Google's documented Maps URL", () => {
  assert.equal(
    placePageUrl(place("Joe's Café & Bar", { googlePlaceId: "ChIJ-x_1" })),
    "https://www.google.com/maps/search/?api=1&query=Joe's%20Caf%C3%A9%20%26%20Bar&query_place_id=ChIJ-x_1",
  );
});

test("no Google id, no address", () => {
  assert.equal(placePageUrl(place("Stern Grove")), null);
  assert.equal(placePageUrl(place("Bad id", { googleFid: "not-a-fid" })), null);
});

test("a list entry with the same feature id is the place", () => {
  assert.ok(listHasPlace([{ name: "Mission Dolores Park", fid: DOLORES_FID }], place("Dolores Park", { googleFid: DOLORES_FID })));
});

test("two feature ids that differ are different places, even with the same name", () => {
  const entries = [{ name: "Starbucks", fid: "0x1:0x2" }];
  assert.ok(!listHasPlace(entries, place("Starbucks", { googleFid: "0x1:0x3" })));
});

test("without ids, the Google name or the app name is compared", () => {
  const entries = [{ name: "Mission Dolores Park", fid: null }];
  assert.ok(listHasPlace(entries, place("Dolores Park", { googleName: "Mission Dolores Park" })));
  assert.ok(listHasPlace([{ name: "dolores park", fid: null }], place("Dolores Park")));
  assert.ok(!listHasPlace(entries, place("Dolores Park")));
});

test("the plan sorts places into add, in the list, and no Google id", () => {
  const a = place("Alamo Square", { googleFid: "0x808f80a6a1d4b6a9:0x1d4b6a9e2e0a1a01" });
  const b = place("Bernal Heights Park", { googlePlaceId: "ChIJbernal" });
  const c = place("Stern Grove");
  const d = place("Dolores Park", { googleFid: DOLORES_FID });
  const plan = planListAdditions([a, b, c, d], [{ name: "Mission Dolores Park", fid: DOLORES_FID }]);
  assert.deepEqual(
    plan.toAdd.map((x) => x.place.name),
    ["Alamo Square", "Bernal Heights Park"],
  );
  assert.deepEqual(plan.inList, [d]);
  assert.deepEqual(plan.noGoogleId, [c]);
});

test("without the list's contents, every place with an id is opened", () => {
  const d = place("Dolores Park", { googleFid: DOLORES_FID });
  const plan = planListAdditions([d, place("Stern Grove")], null);
  assert.equal(plan.toAdd.length, 1);
  assert.equal(plan.inList.length, 0);
  assert.equal(plan.noGoogleId.length, 1);
});
