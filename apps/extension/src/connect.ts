// "Connect" in the popup: gets a token from the web app without copy and
// paste.
//
// 1. The popup sends { type: "connect" } with the app's URL. We make a
//    random `state` and open <app>/connect?state=... in a new tab.
// 2. You sign in there if needed, and press Connect. The page puts a new
//    token in a hidden element (id "mes-connect") along with the state.
// 3. Whenever a tab finishes loading that page, we run a small script in it
//    (chrome.scripting) that waits for the element and returns the token.
//    The state must match, so a token we didn't ask for is never taken.
// 4. We save the URL and token, and mark the element so the page says
//    "Connected".
//
// Reading the page needs permission for the app's address, which the popup
// asks for before step 1. The pending state is kept in session storage,
// because Chrome stops this worker when it is idle, and sign-in by email
// link can finish in a different tab from the one we opened.

import type { Config } from "./messages";

const CONNECT_KEY = "connect"; // in chrome.storage.session
const GIVE_UP_MS = 30 * 60 * 1000; // a Connect not finished in 30 minutes is dropped

type Pending = { state: string; appUrl: string; origin: string; startedAt: number };

export async function startConnect(appUrl: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let url: URL;
  try {
    url = new URL(appUrl);
  } catch {
    return { ok: false, error: "That URL doesn't look right." };
  }
  const pending: Pending = {
    state: crypto.randomUUID(),
    appUrl: appUrl.replace(/\/+$/, ""),
    origin: url.origin,
    startedAt: Date.now(),
  };
  await chrome.storage.session.set({ [CONNECT_KEY]: pending });
  await chrome.tabs.create({ url: `${pending.appUrl}/connect?state=${pending.state}`, active: true });
  return { ok: true };
}

async function getPending(): Promise<Pending | null> {
  const pending = (await chrome.storage.session.get(CONNECT_KEY))[CONNECT_KEY] as Pending | undefined;
  if (!pending) return null;
  if (Date.now() - pending.startedAt > GIVE_UP_MS) {
    await chrome.storage.session.remove(CONNECT_KEY);
    return null;
  }
  return pending;
}

// Runs inside the app's page, so it must not use anything from outside the
// function. Resolves with the token once the page shows it.
function waitForToken(state: string): Promise<string | null> {
  return new Promise((resolve) => {
    const end = Date.now() + 5 * 60 * 1000;
    const tick = () => {
      const el = document.getElementById("mes-connect");
      if (el && el.dataset.state === state && el.dataset.token) return resolve(el.dataset.token);
      if (Date.now() > end) return resolve(null);
      setTimeout(tick, 300);
    };
    tick();
  });
}

function markReceived() {
  document.getElementById("mes-connect")?.setAttribute("data-received", "1");
}

async function onTabUpdated(tabId: number, info: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) {
  if (info.status !== "complete" || !tab.url) return;
  const pending = await getPending();
  if (!pending) return;
  let url: URL;
  try {
    url = new URL(tab.url);
  } catch {
    return;
  }
  if (url.origin !== pending.origin || url.pathname !== "/connect" || url.searchParams.get("state") !== pending.state) return;

  // If the tab goes to another page first, Chrome rejects this; the next
  // load of the connect page tries again.
  const results = await chrome.scripting
    .executeScript({ target: { tabId }, func: waitForToken, args: [pending.state] })
    .catch(() => null);
  const token = results?.[0]?.result;
  if (typeof token !== "string" || !token) return;

  // Another tab may have finished first.
  const still = await getPending();
  if (still?.state !== pending.state) return;
  const config: Config = { appUrl: pending.appUrl, token };
  await chrome.storage.local.set({ config });
  await chrome.storage.session.remove(CONNECT_KEY);
  await chrome.scripting.executeScript({ target: { tabId }, func: markReceived }).catch(() => {});
}

export function listenForConnect() {
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    onTabUpdated(tabId, info, tab).catch(() => {});
  });
}
