import type {
  ExtCreateRequest,
  ExtLinkRequest,
  ExtPlaceResponse,
  ExtPlacesResponse,
} from "@repo/core";
import type { ListSummary } from "./bulk";

// Messages from the content script and popup to the background worker.
// The background worker makes every request to the web app, because a
// content script's requests are treated as coming from google.com.

export type Config = { appUrl: string; token: string };

export const DEFAULT_CONFIG: Config = { appUrl: "http://localhost:3000", token: "" };

// A Google Maps list the extension has seen open, kept so "Update all lists"
// can open it again. Only lists named like a type's list are kept.
export type SavedList = { typeId: string; title: string; url: string };

// Sent to a tab that "Update all lists" opened: the list to update there.
export type ListTurn = { list: SavedList; position: number; count: number };

// ---- adding a type's places to its Google Maps list (add-to-list.ts) ----

// A place to open and save to the list.
export type AddItem = {
  placeId: string; // the place in the app
  name: string;
  url: string; // a Google Maps search that should open its page
  fid: string | null; // Google's feature id for it, if the app has it
  googlePlaceId: string | null;
};

export type AddSummary = {
  list: string; // the list's title
  added: { name: string; googleName: string | null }[];
  alreadyThere: string[];
  // `page` is true when the extension couldn't work Google's page, as
  // opposed to a place it had no Google id for.
  skipped: { name: string; reason: string; page: boolean }[];
  createdList: boolean;
  stopped: boolean;
  error: string | null; // why the run ended early
  notShown: string[] | null; // added, but not in the list when it was read again; null if not read again
};

export type AddPlan = { queue: AddItem[]; alreadyThere: string[]; skipped: AddSummary["skipped"] };

// What a tab taking part in an add run should do now.
export type AddTurn =
  | { kind: "read"; listTitle: string; typeId: string }
  | {
      kind: "place";
      listTitle: string;
      create: boolean;
      item: AddItem;
      position: number; // 1-based
      count: number;
      pauseMs: number; // wait this long after the place, before the next
      batchPause: boolean; // the pause is the longer one between batches
    }
  | { kind: "done"; summary: AddSummary };

export type AddOutcome =
  | { kind: "added" | "created" | "already there"; googleName: string | null }
  | { kind: "problem"; reason: string; page: boolean; noList?: boolean };

export type Request =
  | { type: "getConfig" }
  | { type: "setConfig"; config: Config }
  | { type: "connect"; appUrl: string }
  | { type: "getPlaces" }
  | { type: "link"; body: ExtLinkRequest }
  | { type: "create"; body: ExtCreateRequest }
  | { type: "openOptions" }
  | { type: "rememberList"; list: SavedList }
  | { type: "getLists" }
  | { type: "updateAllLists" }
  | { type: "tabReady" }
  | { type: "listDone"; summary: ListSummary }
  // From the list page panel (with the plan) or the popup (without).
  | { type: "startAdd"; typeId: string; create: boolean; listTitle?: string; listUrl?: string | null; plan?: AddPlan }
  | { type: "addTabReady" }
  | { type: "addPlan"; plan: AddPlan } // the list was read
  | { type: "addPlanFailed"; error: string }
  | { type: "addPlaceDone"; outcome: AddOutcome }
  | { type: "stopAdd" };

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

type Responses = {
  getConfig: Config;
  setConfig: Config;
  connect: { ok: true } | { ok: false; error: string };
  getPlaces: ApiResult<ExtPlacesResponse>;
  link: ApiResult<ExtPlaceResponse>;
  create: ApiResult<ExtPlaceResponse>;
  openOptions: null;
  rememberList: null;
  getLists: SavedList[];
  updateAllLists: { ok: true } | { ok: false; error: string };
  tabReady: ListTurn | null;
  listDone: null;
  startAdd: { ok: true } | { ok: false; error: string };
  addTabReady: AddTurn | null;
  addPlan: null;
  addPlanFailed: null;
  addPlaceDone: null;
  stopAdd: null;
};

export type ResponseFor<R extends Request> = Responses[R["type"]];

export function send<R extends Request>(req: R): Promise<ResponseFor<R>> {
  return chrome.runtime.sendMessage(req) as Promise<ResponseFor<R>>;
}

// Sent from the background worker to the content script.
export type TabMessage =
  | { type: "fill-note" }
  | { type: "allListsDone"; summaries: ListSummary[] }
  | { type: "addDone"; summary: AddSummary }; // the add run ended on this page
