// The popup's "Add places to a list" section. Kept apart from the settings
// in popup.ts. The run itself is in add-run.ts.

import type { ExtPlacesResponse } from "@repo/core";
import { send, type SavedList } from "./messages";

const typeSelect = document.getElementById("addType") as HTMLSelectElement;
const create = document.getElementById("addCreate") as HTMLInputElement;
const hint = document.getElementById("addHint") as HTMLParagraphElement;
const start = document.getElementById("addPlaces") as HTMLButtonElement;
const status = document.getElementById("addStatus") as HTMLParagraphElement;

let data: ExtPlacesResponse | null = null;
let lists: SavedList[] = [];

function describe() {
  const type = data?.types.find((t) => t.id === typeSelect.value);
  if (!data || !type) {
    hint.textContent = "";
    start.disabled = true;
    return;
  }
  const places = data.places.filter((p) => p.typeIds.includes(type.id));
  const withId = places.filter((p) => p.googleFid || p.googlePlaceId).length;
  const seen = lists.some((l) => l.typeId === type.id);
  hint.textContent =
    `${places.length} ${type.name} ${places.length === 1 ? "place" : "places"}, ${withId} with a Google id. ` +
    (seen
      ? `It reads your "${type.listName}" list first, then opens and saves each place that isn't in it.`
      : `The extension hasn't seen a list called "${type.listName}" open, so it opens each place and Google's Save menu shows whether it's in the list.`);
  start.disabled = withId === 0;
}

typeSelect.addEventListener("change", describe);

start.addEventListener("click", async () => {
  start.disabled = true;
  status.textContent = "";
  const res = await send({ type: "startAdd", typeId: typeSelect.value, create: create.checked });
  if (res.ok) window.close();
  else {
    status.textContent = res.error;
    start.disabled = false;
  }
});

export async function showAddSection() {
  const [res, saved] = await Promise.all([send({ type: "getPlaces" }), send({ type: "getLists" })]);
  lists = saved;
  if (!res.ok) {
    hint.textContent = "Connect to the app above first.";
    return;
  }
  data = res.data;
  const before = typeSelect.value;
  typeSelect.replaceChildren(
    ...data.types.map((t) => {
      const option = document.createElement("option");
      option.value = t.id;
      option.textContent = `${t.emoji} ${t.listName}`;
      return option;
    }),
  );
  if (data.types.some((t) => t.id === before)) typeSelect.value = before;
  describe();
}
