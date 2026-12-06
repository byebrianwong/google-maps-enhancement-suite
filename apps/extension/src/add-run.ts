// Runs "add missing places" from the background worker: adds each place of
// a type to that type's saved list in Google Maps.
//
// Saving a place to a list has to happen on the place's own page, so one
// tab goes from place to place. Each page load starts the content script
// afresh, so the run is kept here, in session storage (Chrome stops this
// worker when it is idle). On each page the content script asks what to do
// ("addTabReady"), does it (add-to-list.ts), and reports back. Then this
// file moves the tab to the next place.
//
// A run started from the popup first opens the list, if the extension has
// seen it, to read which places are in it already. One started from the
// list page's panel brings that plan with it. When it ends, the tab goes
// back to the list, which shows how it went.

import { planListAdditions, sameName, type ExtPlacesResponse } from "@repo/core";
import type { AddItem, AddOutcome, AddPlan, AddSummary, AddTurn, ApiResult, Request, SavedList } from "./messages";

const RUN_KEY = "addRun"; // in chrome.storage.session

// Google may treat a fast burst of saves as a robot. So there is a pause
// after each place, and a longer one after every batch.
export const PAUSE_MS = 2500;
export const BATCH_SIZE = 10;
export const BATCH_PAUSE_MS = 20_000;

type AddRun = {
  tabId: number;
  typeId: string;
  listTitle: string;
  listUrl: string | null; // to go back to at the end; null if never opened
  create: boolean; // make the list if Google has none by that name
  phase: "read" | "add" | "done";
  queue: AddItem[];
  index: number;
  summary: AddSummary;
  stop: boolean;
};

export type AddDeps = {
  getPlaces: () => Promise<ApiResult<ExtPlacesResponse>>;
  savedLists: () => Promise<Record<string, SavedList>>;
};

export function emptyAddSummary(list: string, error: string | null = null): AddSummary {
  return { list, added: [], alreadyThere: [], skipped: [], createdList: false, stopped: false, error, notShown: null };
}

// Which of the type's places to open. `entries` are the places the list
// shows, or null if it couldn't be read.
export function planFor(data: ExtPlacesResponse, typeId: string, entries: { name: string; fid: string | null }[] | null): AddPlan {
  const plan = planListAdditions(
    data.places.filter((p) => p.typeIds.includes(typeId)),
    entries,
  );
  return {
    queue: plan.toAdd.map(({ place, url }) => ({
      placeId: place.id,
      name: place.name,
      url,
      hasFid: !!place.googleFid,
      googlePlaceId: place.googlePlaceId,
    })),
    alreadyThere: plan.inList.map((p) => p.name),
    skipped: plan.noGoogleId.map((p) => ({
      name: p.name,
      reason: "the app has no Google id for it. Open it in Google Maps and link it in the panel first.",
      page: false,
    })),
  };
}

async function getRun(): Promise<AddRun | null> {
  return ((await chrome.storage.session.get(RUN_KEY))[RUN_KEY] as AddRun | undefined) ?? null;
}

async function setRun(run: AddRun) {
  await chrome.storage.session.set({ [RUN_KEY]: run });
}

async function clearRun() {
  await chrome.storage.session.remove(RUN_KEY);
}

// A run whose tab is gone is over.
async function runningElsewhere(): Promise<boolean> {
  const run = await getRun();
  if (!run) return false;
  const tab = await chrome.tabs.get(run.tabId).catch(() => null);
  if (tab) return true;
  await clearRun();
  return false;
}

async function start(
  req: Extract<Request, { type: "startAdd" }>,
  tabId: number | undefined,
  deps: AddDeps,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (await runningElsewhere()) return { ok: false, error: "Places are already being added in another tab. Stop that first." };
  const res = await deps.getPlaces();
  if (!res.ok) return { ok: false, error: res.error };
  const type = res.data.types.find((t) => t.id === req.typeId);
  if (!type) return { ok: false, error: "That type is gone from the app. Reload and try again." };
  const listTitle = req.listTitle ?? type.listName;
  const base = { typeId: type.id, listTitle, create: req.create, index: 0, stop: false, summary: emptyAddSummary(listTitle) };

  // From the list page's panel: the plan is made, and the tab is the list's.
  if (req.plan) {
    if (tabId == null) return { ok: false, error: "Couldn't tell which tab to use." };
    const run: AddRun = { ...base, tabId, listUrl: req.listUrl ?? null, phase: "add", queue: [] };
    await setRun(run);
    await applyPlan(run, req.plan);
    return { ok: true };
  }

  // From the popup: read the list first if the extension knows where it is.
  const saved = (await deps.savedLists())[type.id];
  const listUrl = saved && sameName(saved.title, listTitle) ? saved.url : null;
  const plan = listUrl ? null : planFor(res.data, type.id, null);
  if (plan && plan.queue.length === 0) {
    return {
      ok: false,
      error:
        plan.skipped.length > 0
          ? `None of your ${type.name} places has a Google id yet. Link them in Google Maps first.`
          : `You have no ${type.name} places yet.`,
    };
  }
  const tab = await chrome.tabs.create({ url: "about:blank", active: true });
  if (tab.id == null) return { ok: false, error: "Couldn't open a tab." };
  // The run is stored before the tab loads anything, so the tab finds it.
  const run: AddRun = { ...base, tabId: tab.id, listUrl, phase: listUrl ? "read" : "add", queue: [] };
  await setRun(run);
  if (plan) await applyPlan(run, plan);
  else await chrome.tabs.update(tab.id, { url: listUrl! });
  return { ok: true };
}

async function applyPlan(run: AddRun, plan: AddPlan) {
  run.queue = plan.queue;
  run.index = 0;
  run.phase = "add";
  run.summary.alreadyThere.push(...plan.alreadyThere);
  run.summary.skipped.push(...plan.skipped);
  if (run.stop || run.queue.length === 0) {
    run.summary.stopped = run.stop;
    await finish(run);
    return;
  }
  await setRun(run);
  await chrome.tabs.update(run.tabId, { url: run.queue[0].url });
}

async function turn(tabId: number | undefined): Promise<AddTurn | null> {
  const run = await getRun();
  if (!run || run.tabId !== tabId) return null;
  if (run.phase === "read") return { kind: "read", listTitle: run.listTitle, typeId: run.typeId };
  if (run.phase === "done") {
    await clearRun();
    return { kind: "done", summary: run.summary };
  }
  const position = run.index + 1;
  const count = run.queue.length;
  const last = position >= count;
  const batchPause = !last && position % BATCH_SIZE === 0;
  return {
    kind: "place",
    listTitle: run.listTitle,
    create: run.create,
    item: run.queue[run.index],
    position,
    count,
    pauseMs: last ? 0 : batchPause ? BATCH_PAUSE_MS : PAUSE_MS,
    batchPause,
  };
}

async function placeDone(tabId: number | undefined, outcome: AddOutcome) {
  const run = await getRun();
  if (!run || run.tabId !== tabId || run.phase !== "add") return;
  const item = run.queue[run.index];
  const s = run.summary;
  if (outcome.kind === "problem") {
    s.skipped.push({ name: item.name, reason: outcome.reason, page: outcome.page });
    if (outcome.noList) {
      s.error =
        `Google Maps has no list called "${run.listTitle}". Make it in Google Maps, or tick ` +
        `"Create the list" in the extension's menu, and run it again.`;
    }
  } else if (outcome.kind === "already there") {
    s.alreadyThere.push(item.name);
  } else {
    s.added.push({ name: item.name, googleName: outcome.googleName });
    if (outcome.kind === "created") {
      s.createdList = true;
      run.create = false; // made once is enough
    }
  }
  run.index++;
  if (run.stop) s.stopped = true;
  if (s.error || run.stop || run.index >= run.queue.length) {
    await finish(run);
    return;
  }
  await setRun(run);
  await chrome.tabs.update(run.tabId, { url: run.queue[run.index].url });
}

// Ends the run. The tab goes back to the list to show how it went, or, if
// the extension has never seen the list open, shows it on the page it is on.
async function finish(run: AddRun) {
  if (run.listUrl) {
    run.phase = "done";
    await setRun(run);
    await chrome.tabs.update(run.tabId, { url: run.listUrl });
    return;
  }
  await clearRun();
  chrome.tabs.sendMessage(run.tabId, { type: "addDone", summary: run.summary }).catch(() => {});
}

async function stop(tabId: number | undefined) {
  const run = await getRun();
  if (!run || (tabId != null && run.tabId !== tabId)) return;
  run.stop = true;
  if (run.phase === "read") {
    run.summary.stopped = true;
    await finish(run);
    return;
  }
  await setRun(run);
}

// Handles the add-run messages. Returns undefined for any other message.
export async function handleAddMessage(req: Request, sender: chrome.runtime.MessageSender, deps: AddDeps): Promise<unknown> {
  const tabId = sender.tab?.id;
  switch (req.type) {
    case "startAdd":
      return start(req, tabId, deps);
    case "addTabReady":
      return turn(tabId);
    case "addPlan": {
      const run = await getRun();
      if (run && run.tabId === tabId && run.phase === "read") await applyPlan(run, req.plan);
      return null;
    }
    case "addPlanFailed": {
      const run = await getRun();
      if (run && run.tabId === tabId) {
        run.summary.error = req.error;
        await clearRun();
        chrome.tabs.sendMessage(run.tabId, { type: "addDone", summary: run.summary }).catch(() => {});
      }
      return null;
    }
    case "addPlaceDone":
      await placeDone(tabId, req.outcome);
      return null;
    case "stopAdd":
      await stop(tabId);
      return null;
  }
  return undefined;
}

// Closing the tab ends the run.
export async function onTabClosed(tabId: number) {
  if ((await getRun())?.tabId === tabId) await clearRun();
}
