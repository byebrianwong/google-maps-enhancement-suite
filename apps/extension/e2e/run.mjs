// End-to-end test for the extension, on real Google Maps pages.
//
// It starts the web app on a free port with its own throwaway database (your
// real data is never touched), loads the built extension into Playwright's
// Chromium, and checks: settings popup, connecting from the popup, matching
// and linking a place,
// adding a new place, filling a note field, for all types and for one
// type's Google Maps list, updating every note in a list at once, and
// adding a type's places to its Google Maps list.
//
// The database is PGlite, in memory, served on a local port by
// pglite-socket so the web app and this test can both reach it. The app runs
// without Supabase, in "local" sign-in mode (see apps/web/src/lib/supabase/config.ts).
//
// Google Maps is used signed out, so there is no real list note to edit.
// The fill test uses a text box the test adds to the Google Maps page. The
// list tests use stand-in list pages served at Google Maps addresses (see
// fake-list.mjs), because a real saved list needs a signed-in account. So
// does the Save menu on a place's page, so adding places to a list uses
// stand-in place pages too.
//
// Run with: npm run test:e2e  (from the repo root)

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { chromium } from "playwright-core";
import { fakeListPage, fakePlacePage } from "./fake-list.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(here, "..");
const distDir = path.join(extDir, "dist");
const webDir = path.resolve(extDir, "../web");
const work = path.join(extDir, ".e2e");
const shots = process.env.E2E_SHOTS ?? path.join(work, "shots");

// A port nothing is using. Fixed ports let two copies of this test, run from
// different worktrees, collide: the second would test the first one's app.
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const PORT = await freePort();
const APP = `http://localhost:${PORT}`;
const PG_PORT = await freePort();
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/postgres`;
const TOKEN = "e2e-test-token";
// NEXT_DIST_DIR gives this server its own build folder, so it can run while
// `npm run dev` is running (Next.js allows one dev server per build folder).
// The Supabase settings are set empty so a .env.local can't turn sign-in on.
const env = {
  ...process.env,
  DATABASE_URL,
  DATABASE_MIGRATION_URL: "",
  // One connection for the app. PGlite has a single session, so two queries
  // sent at once on two connections mix up ("unnamed prepared statement
  // does not exist") and a request fails. Real Postgres doesn't do this.
  DATABASE_POOL_MAX: "1",
  NEXT_PUBLIC_SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
  NEXT_DIST_DIR: ".next-e2e",
  NODE_ENV: "development",
};

// The test's own handle on the database. execute() takes "?" placeholders,
// like the test used before the app moved to Postgres. It asks PGlite
// directly, not through the port the app uses: PGlite has a single session,
// so a query sent on a second connection at the same moment as one of the
// app's makes the app's fail.
async function connectDb(pg) {
  // The app always names the schema itself, so this doesn't affect it.
  await pg.exec("set search_path to maps_enhancement_suite");
  return {
    async execute(query) {
      const { sql: text, args = [] } = typeof query === "string" ? { sql: query } : query;
      let n = 0;
      const { rows } = await pg.query(text.replace(/\?/g, () => `$${++n}`), args);
      return { rows };
    },
  };
}

// Real Google Maps URLs, copied 2026-10-03.
const DOLORES =
  "https://www.google.com/maps/place/Mission+Dolores+Park/@37.7602015,-122.4267959,17z/data=!3m1!4b1!4m6!3m5!1s0x808f7e1779aa70a7:0xa618e4eff1228d60!8m2!3d37.7602015!4d-122.4267959!16zL20vMDN6eXNz";
const DOLORES_FID = "0x808f7e1779aa70a7:0xa618e4eff1228d60";
const CORONA =
  "https://www.google.com/maps/place/Corona+Heights+Dog+Run/@37.7653491,-122.4401825,17z/data=!3m1!4b1!4m6!3m5!1s0x808f7e020f206785:0xa8ba1cd74c4aefb2!8m2!3d37.7653491!4d-122.4401825!16s%2Fg%2F11fx9gv98t";
const CORONA_FID = "0x808f7e020f206785:0xa8ba1cd74c4aefb2";

// Stand-in places for the list pages. Each opens at a Google Maps place
// address in Google's format, with a made-up feature id.
const placeUrl = (name, fid, lat, lng) =>
  `https://www.google.com/maps/place/${name.replace(/ /g, "+")}/@${lat},${lng},17z/data=!3m1!4b1!4m6!3m5!1s${fid}!8m2!3d${lat}!4d${lng}!16s`;
const ALAMO_FID = "0x808f80a6a1d4b6a9:0x1d4b6a9e2e0a1a01";
const DUBOCE_FID = "0x808f7e2000000002:0xd0b0c";
const LAFAYETTE_FID = "0x808580c000000003:0xfa1e";
const ALAMO = placeUrl("Alamo Square", ALAMO_FID, 37.776357, -122.434694);
const DUBOCE = placeUrl("Duboce Park", DUBOCE_FID, 37.769, -122.4334);
const LAFAYETTE = placeUrl("Lafayette Park", LAFAYETTE_FID, 37.7916, -122.4277);
const GOLDEN_GATE = placeUrl("Golden Gate Park", "0x80858700000000a4:0x66a7", 37.7694, -122.4862);
const DOG_LIST_URL = "https://www.google.com/maps/@37.77,-122.44,13z/data=!4m3!11m2!2sE2eDogParks!3e3";
const BABY_LIST_URL = "https://www.google.com/maps/@37.78,-122.43,13z/data=!4m3!11m2!2sE2eBabyPark!3e3";
const SAVE_FAILS_LIST_URL = "https://www.google.com/maps/@37.76,-122.43,13z/data=!4m3!11m2!2sE2eSaveFails!3e3";
const FAKE_LISTS = {
  E2eDogParks: {
    id: "E2eDogParks",
    title: "Dog parks",
    openPlace: "beside",
    items: [
      { name: "Mission Dolores Park", url: DOLORES, note: "Bring water." },
      { name: "Corona Heights Dog Run", url: CORONA },
      { name: "Alamo Square", url: ALAMO },
      { name: "Golden Gate Park", url: GOLDEN_GATE },
      { name: "Duboce Park", url: DUBOCE },
    ],
  },
  E2eBabyPark: {
    id: "E2eBabyPark",
    title: "Baby park",
    openPlace: "replace",
    items: [
      { name: "Mission Dolores Park", url: DOLORES },
      { name: "Lafayette Park", url: LAFAYETTE, note: "Shady benches by the playground." },
      { name: "Duboce Park", url: DUBOCE },
    ],
  },
  // The second place's note never saves, while "Saved" is still showing
  // from the first.
  E2eSaveFails: {
    id: "E2eSaveFails",
    title: "Weekend ideas",
    openPlace: "beside",
    items: [
      { name: "Mission Dolores Park", url: DOLORES },
      { name: "Corona Heights Dog Run", url: CORONA, saveFails: true },
    ],
  },
};

// Stand-in place pages for adding places to a list, opened by cid or by
// Places id the way the extension opens them.
const BERNAL_FID = "0x808f7e5000000005:0xbe51";
const FUNSTON_FID = "0x808f7e6000000006:0xf057";
const MCLAREN_FID = "0x808f7e7000000007:0x3c1a";
const CRISSY_FID = "0x808f7e8000000008:0xc415";
const BAKER_FID = "0x808f7eb00000000b:0xba4e";
const GLEN_FID = "0x808f7e9000000009:0x91e2"; // the app's Glen Park
const GLEN_CANYON_FID = "0x808f7ea00000000a:0x91ec"; // what a search for it opens
const FAKE_PLACES = [
  { name: "Bernal Heights Park", fid: BERNAL_FID, placeId: "ChIJE2eBernal", lat: 37.7432, lng: -122.4145 },
  { name: "Fort Funston", fid: FUNSTON_FID, lat: 37.7136, lng: -122.5025 },
  { name: "McLaren Park", fid: MCLAREN_FID, lat: 37.7183, lng: -122.4196, savedIn: ["Dog parks"] },
  // In another list already, so its button says "Saved" from the start.
  { name: "Crissy Field", fid: CRISSY_FID, lat: 37.8039, lng: -122.4644, savedIn: ["Favorites"] },
  { name: "Baker Beach", fid: BAKER_FID, lat: 37.7936, lng: -122.4836, shortMenu: true },
  // A search for "Glen Park" opens a different place than the app's.
  { name: "Glen Canyon Park", search: "Glen Park", fid: GLEN_CANYON_FID, lat: 37.7406, lng: -122.4417 },
].map((p) => ({ ...p, url: placeUrl(p.name, p.fid, p.lat, p.lng) }));
function fakePlaceFor(href) {
  const url = new URL(href);
  if (url.hostname !== "www.google.com" || !url.pathname.startsWith("/maps")) return null;
  // The extension opens places with a Maps search (placePageUrl in @repo/core).
  if (!url.pathname.startsWith("/maps/search/") || url.searchParams.get("api") !== "1") return null;
  const query = url.searchParams.get("query");
  const placeId = url.searchParams.get("query_place_id");
  return FAKE_PLACES.find((p) => (placeId ? p.placeId === placeId : (p.search ?? p.name) === query)) ?? null;
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` (${detail})` : ""}`);
}

function findChromium() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  try {
    const p = chromium.executablePath();
    if (existsSync(p)) return p;
  } catch {}
  // Fall back to the newest Chromium Playwright has downloaded before.
  const cache = path.join(homedir(), "Library/Caches/ms-playwright");
  const dirs = existsSync(cache)
    ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
    : [];
  for (const d of dirs) {
    for (const arch of ["chrome-mac-arm64", "chrome-mac", "chrome-mac-x64"]) {
      const p = path.join(cache, d, arch, "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
      if (existsSync(p)) return p;
    }
  }
  throw new Error("No Chromium found. Run: npx playwright-core install chromium");
}

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "inherit", ...opts });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`))));
  });
}

async function waitForServer(url, ms, proc) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Without this, another program on the same port would pass for our server.
    if (proc.exitCode !== null || proc.signalCode !== null) throw new Error("The web app stopped before it was ready");
    try {
      await fetch(url);
      return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server at ${url} did not start`);
}

async function placeRow(db, where, args) {
  const r = await db.execute({ sql: `select id, name, google_fid, source from places where ${where}`, args });
  return r.rows[0] ?? null;
}

let server;
let ctx;
let pg;
let pgServer;
let db;
try {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  mkdirSync(shots, { recursive: true });

  // 1. A fresh database with the seeded types, then test data.
  pg = await PGlite.create();
  pgServer = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: PG_PORT, maxConnections: 20 });
  await pgServer.start();
  await run("npm", ["run", "setup"], { cwd: webDir, env });
  db = await connectDb(pg);
  await db.execute({
    sql: "insert into extension_tokens (id, email, label, token_hash) values ('t-e2e', 'local', 'e2e', ?)",
    args: [createHash("sha256").update(TOKEN).digest("hex")],
  });
  await db.execute("update place_types set google_list_name = 'Dog parks' where id = 'dog'");
  const now = new Date();
  const visitAt = Date.UTC(2026, 8, 25, 18, 0);
  await db.execute({
    sql: "insert into places (id, name, lat, lng, source, created_at, updated_at) values ('p-dolores', 'Dolores Park', 37.7596, -122.4269, 'manual', ?, ?)",
    args: [now, now],
  });
  await db.execute("insert into place_type_tags (place_id, type_id) values ('p-dolores', 'dog'), ('p-dolores', 'baby')");
  for (const [criterion, value] of [["dog-grass", 5], ["dog-space", 4], ["baby-paths", 3]]) {
    await db.execute({
      sql: "insert into ratings (place_id, criterion_id, value, updated_at) values ('p-dolores', ?, ?, ?)",
      args: [criterion, value, now],
    });
  }
  await db.execute({
    sql: "insert into visits (id, place_id, type_id, visited_at) values ('v1', 'p-dolores', 'dog', ?)",
    args: [new Date(visitAt)],
  });
  const visitLabel = new Date(visitAt).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const expectedBlock = `🐕 🌕🌕🌕🌕🌗 4.5\n👶 🌕🌕🌕🌑🌑 3.0\n🌙 Maps Enhancement Suite · last visit ${visitLabel}`;
  const dogListBlock = `🐕 🌕🌕🌕🌕🌗 4.5\nGrass quality 5/5 · Room to run 4/5\n🌙 Maps Enhancement Suite · last visit ${visitLabel}`;

  // 2. The web app on its own port.
  // In its own process group, so stopping it also stops the Next.js server
  // that npx starts.
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], { cwd: webDir, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  server.on("exit", (code) => {
    if (code) console.error(`web app exited ${code}:\n${serverLog}`);
  });
  await waitForServer(`${APP}/api/ext/places`, 90_000, server);
  const denied = await fetch(`${APP}/api/ext/places`);
  check("API refuses requests without the token", denied.status === 401, `HTTP ${denied.status}`);
  const allowed = await fetch(`${APP}/api/ext/places`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  check("API answers with the token", allowed.status === 200, `HTTP ${allowed.status}`);
  const apiBody = await allowed.json();
  const apiDog = apiBody.types.find((t) => t.id === "dog");
  check(
    "API sends each type's list name, criteria and the place's ratings",
    apiDog?.listName === "Dog parks" && apiDog?.criteria.length === 7 && apiBody.places[0]?.ratings["dog-grass"] === 5,
  );

  // 3. Chromium with the extension. "--headless=new" keeps extensions working.
  ctx = await chromium.launchPersistentContext(path.join(work, "profile"), {
    executablePath: findChromium(),
    headless: false,
    args: ["--headless=new", `--disable-extensions-except=${distDir}`, `--load-extension=${distDir}`],
    viewport: { width: 1280, height: 860 },
    // Google Maps installs a service worker, and pages it serves skip
    // ctx.route(), so the stand-in list pages would never load. The
    // extension's own worker is not affected.
    serviceWorkers: "block",
  });
  await ctx.route(/!2sE2e\w+/, (route) => {
    const id = /!2s(E2e\w+)/.exec(route.request().url())[1];
    return route.fulfill({ contentType: "text/html", body: fakeListPage(FAKE_LISTS[id]) });
  });
  await ctx.route(
    (url) => !!fakePlaceFor(url.href),
    (route) => route.fulfill({ contentType: "text/html", body: fakePlacePage(fakePlaceFor(route.request().url())) }),
  );
  let [worker] = ctx.serviceWorkers();
  if (!worker) worker = await ctx.waitForEvent("serviceworker", { timeout: 15_000 });
  const extId = new URL(worker.url()).host;
  check("extension loads", !!extId, extId);

  // 4. Settings popup.
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.fill("#appUrl", APP);
  await popup.click("#pasteToken summary");
  await popup.fill("#token", TOKEN);
  await popup.click("#save");
  await popup.waitForFunction(() => /Connected|Can't|Wrong|No token/.test(document.querySelector("#status")?.textContent ?? ""), null, { timeout: 15_000 });
  const popupStatus = await popup.textContent("#status");
  check("popup connects to the app", popupStatus?.startsWith("Connected. 1 place,") ?? false, popupStatus ?? "");
  await popup.screenshot({ path: path.join(shots, "1-popup.png") });

  // 4b. Connect from the popup: it opens the app's /connect page, and the
  //     extension takes the new token from there.
  const settingsPage = await fetch(`${APP}/settings`, { redirect: "manual" });
  check("pages open without sign-in in local mode", settingsPage.status === 200, `HTTP ${settingsPage.status}`);
  const [connectTab] = await Promise.all([ctx.waitForEvent("page"), popup.click("#connect")]);
  await connectTab.waitForLoadState("domcontentloaded");
  const connectUrl = new URL(connectTab.url());
  check("Connect opens the app's connect page", connectUrl.pathname === "/connect" && /^[\w-]{16,}$/.test(connectUrl.searchParams.get("state") ?? ""), connectTab.url());
  await connectTab.getByRole("button", { name: "Connect" }).click({ timeout: 60_000 });
  await connectTab.getByText("Connected.").waitFor({ timeout: 20_000 });
  const connected = await popup.evaluate(() => chrome.storage.local.get("config"));
  check(
    "the extension saves the token from the connect page",
    connected.config?.appUrl === APP && typeof connected.config?.token === "string" && connected.config.token.length > 30 && connected.config.token !== TOKEN,
  );
  const tokenRows = await db.execute("select label from extension_tokens order by created_at");
  check("the app keeps a token per connected browser", tokenRows.rows.length === 2 && tokenRows.rows[1].label.startsWith("Connected "), tokenRows.rows.map((r) => r.label).join(", "));
  await connectTab.screenshot({ path: path.join(shots, "1b-connect.png") });
  await connectTab.close();
  await popup.reload();
  await popup.waitForFunction(() => /Connected|Can't|Wrong|Not connected/.test(document.querySelector("#status")?.textContent ?? ""), null, { timeout: 15_000 });
  const reconnected = await popup.textContent("#status");
  check("the popup works with the new token", reconnected?.startsWith("Connected. 1 place,") ?? false, reconnected ?? "");
  await popup.close();

  // 5. A place that is saved in the app under a different name.
  const page = await ctx.newPage();
  await page.goto(DOLORES, { waitUntil: "domcontentloaded" });
  const panel = page.locator("#maps-enhancement-suite .panel");
  await panel.getByText("Looks like").waitFor({ timeout: 20_000 });
  check("matches Mission Dolores Park to the saved Dolores Park", (await panel.innerText()).includes("Dolores Park"));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, "2-likely-match.png") });

  await panel.getByRole("button", { name: "Link", exact: true }).click();
  await panel.getByRole("button", { name: "Fill note" }).waitFor({ timeout: 10_000 });
  const linked = await placeRow(db, "id = 'p-dolores'", []);
  check("Link stores Google's place id", linked?.google_fid === DOLORES_FID, String(linked?.google_fid));
  check("panel shows moons", (await panel.innerText()).includes("🌕🌕🌕🌕🌗"));
  await page.screenshot({ path: path.join(shots, "3-linked.png") });

  // 6. Fill a note field. Google's real note field needs a signed-in list,
  //    so the test adds a text box to the Google Maps page instead.
  await page.evaluate(() => {
    const t = document.createElement("textarea");
    t.id = "e2e-note";
    t.value = "Park on 18th St.";
    t.style.cssText = "position:fixed;left:24px;bottom:24px;z-index:2147483001;width:420px;height:110px;font:14px system-ui";
    document.body.append(t);
    t.focus();
  });
  await panel.getByRole("button", { name: "Fill note" }).click();
  const filled = await page.inputValue("#e2e-note");
  check("Fill writes the moons above the person's own text", filled === `${expectedBlock}\nPark on 18th St.`, JSON.stringify(filled));
  const stillFocused = await page.evaluate(() => document.activeElement?.id === "e2e-note");
  check("clicking Fill keeps the cursor in the note field", stillFocused);
  await page.screenshot({ path: path.join(shots, "4-filled.png") });

  await panel.getByRole("button", { name: "Fill note" }).click();
  check("filling twice changes nothing", (await page.inputValue("#e2e-note")) === filled);
  check("and says the note is up to date", (await panel.innerText()).includes("already up to date"));

  // The keyboard shortcut arrives through the background worker.
  await page.evaluate(() => {
    const t = document.getElementById("e2e-note");
    t.value = "only my text";
    t.focus();
  });
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://www.google.com/maps/*" });
    await chrome.tabs.sendMessage(tab.id, { type: "fill-note" });
  });
  await page.waitForFunction(() => document.getElementById("e2e-note").value.startsWith("🐕"));
  check("the shortcut's message fills the note", (await page.inputValue("#e2e-note")) === `${expectedBlock}\nonly my text`);

  // 6b. The note for one type's list: that type's score and its ratings.
  await panel.getByRole("button", { name: "🐕 Dog parks" }).click();
  check("the preview shows the Dog parks note", (await panel.locator("pre.note").innerText()) === dogListBlock);
  await page.focus("#e2e-note"); // it holds the all-types note and "only my text"
  await panel.getByRole("button", { name: "Fill note" }).click();
  check(
    "Fill for the Dog parks list replaces the block and keeps the person's text",
    (await page.inputValue("#e2e-note")) === `${dogListBlock}\nonly my text`,
    JSON.stringify(await page.inputValue("#e2e-note")),
  );
  await page.screenshot({ path: path.join(shots, "4b-dog-list.png") });
  await page.reload({ waitUntil: "domcontentloaded" });
  await panel.getByRole("button", { name: "Fill note" }).waitFor({ timeout: 20_000 });
  await page.waitForFunction(
    () => document.getElementById("maps-enhancement-suite")?.shadowRoot?.querySelector('button.chip[aria-pressed="true"]')?.textContent === "🐕 Dog parks",
    null,
    { timeout: 5_000 },
  ).catch(() => {});
  check(
    "the chosen list is remembered after a reload",
    (await panel.locator('button.chip[aria-pressed="true"]').innerText()) === "🐕 Dog parks",
  );
  await panel.getByRole("button", { name: "All types" }).click();

  // It must not write into Google's search box.
  await page.locator('input[name="q"]').first().focus();
  const before = await page.locator('input[name="q"]').first().inputValue();
  await panel.getByRole("button", { name: "Fill note" }).click();
  const after = await page.locator('input[name="q"]').first().inputValue();
  check("refuses to fill the search box", before === after && (await panel.innerText()).includes("search box"));

  // 7. A place that is not in the app yet.
  await page.goto(CORONA, { waitUntil: "domcontentloaded" });
  await panel.getByText("isn't in Maps Enhancement Suite yet").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, "5-not-saved.png") });
  await panel.getByRole("button", { name: "👶 Baby park" }).click(); // leave only Dog park selected
  // The panel starts reloading its places, and the answer (without this
  // place) only arrives after the place is added.
  await worker.evaluate(() => {
    const realFetch = self.fetch;
    self.heldAnswer = "none";
    self.fetch = async (url, init) => {
      const res = await realFetch(url, init);
      if (self.heldAnswer === "none" && (init?.method ?? "GET") === "GET" && String(url).includes("/api/ext/places")) {
        self.heldAnswer = "held";
        await new Promise((r) => setTimeout(r, 3000));
        self.heldAnswer = "sent";
        self.fetch = realFetch;
      }
      return res;
    };
  });
  await panel.getByRole("button", { name: "Reload ratings from the app" }).click();
  await panel.getByRole("button", { name: "Add to Maps Enhancement Suite" }).click();
  await panel.getByRole("button", { name: "Fill note" }).waitFor({ timeout: 10_000 });
  const heldWhenAdded = await worker.evaluate(() => self.heldAnswer);
  for (let i = 0; i < 50 && (await worker.evaluate(() => self.heldAnswer)) !== "sent"; i++) await page.waitForTimeout(100);
  await page.waitForTimeout(500);
  check(
    "a late reload doesn't bring back the Add button",
    heldWhenAdded === "held" &&
      (await panel.getByRole("button", { name: "Add to Maps Enhancement Suite" }).count()) === 0 &&
      (await panel.getByRole("button", { name: "Fill note" }).count()) === 1,
    `reload was ${heldWhenAdded} when the place was added`,
  );
  const created = await placeRow(db, "google_fid = ?", [CORONA_FID]);
  check("Add creates the place, linked to Google", created?.name === "Corona Heights Dog Run" && created?.source === "google");
  const tags = await db.execute({ sql: "select type_id from place_type_tags where place_id = ?", args: [created?.id ?? ""] });
  check("Add uses the chosen types", tags.rows.map((r) => r.type_id).join(",") === "dog", tags.rows.map((r) => r.type_id).join(","));
  await panel.getByRole("button", { name: "👶 Baby park" }).click();
  check("a list for a type the place doesn't have says so", (await panel.innerText()).includes("isn't a Baby park in Maps Enhancement Suite"));
  await panel.getByRole("button", { name: "All types" }).click();
  await page.screenshot({ path: path.join(shots, "6-added.png") });

  // 7b. The app stores a Google place once, however often it is asked to.
  const addPlace = async (body) => {
    const res = await fetch(`${APP}/api/ext/places`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, place: (await res.json()).place };
  };
  const coronaAgain = await addPlace({ name: "Corona Heights Dog Run", lat: 37.7651, lng: -122.4387, typeIds: ["dog"], googleFid: CORONA_FID });
  const coronaRows = await db.execute({ sql: "select id from places where google_fid = ?", args: [CORONA_FID] });
  check(
    "adding a Google place again gives back the saved one",
    coronaAgain.status === 200 && coronaAgain.place?.id === created?.id && coronaRows.rows.length === 1,
    `HTTP ${coronaAgain.status}, ${coronaRows.rows.length} saved`,
  );
  const TWICE_FID = "0x808f7ec00000000c:0x2c1ce";
  const twice = { name: "Twice Park", lat: 37.76, lng: -122.44, googleFid: TWICE_FID };
  const both = await Promise.all([addPlace({ ...twice, typeIds: ["dog"] }), addPlace({ ...twice, typeIds: ["baby"] })]);
  const twiceRows = await db.execute({ sql: "select id from places where google_fid = ?", args: [TWICE_FID] });
  const twiceTypes = await db.execute({ sql: "select type_id from place_type_tags where place_id = ? order by type_id", args: [twiceRows.rows[0]?.id ?? ""] });
  check(
    "two requests for one place save it once, with both types",
    twiceRows.rows.length === 1 && twiceTypes.rows.map((r) => r.type_id).join(",") === "baby,dog",
    `HTTP ${both.map((r) => r.status).join(" and ")}, ${twiceRows.rows.length} saved`,
  );
  // A place imported with only a Places id gets linked, not added again.
  await db.execute({
    sql: "insert into places (id, name, lat, lng, source, google_place_id, created_at, updated_at) values ('p-import', 'Import Park', 37.76, -122.44, 'google', 'ChIJE2eImport', ?, ?)",
    args: [now, now],
  });
  const IMPORT_FID = "0x808f7ed00000000d:0x1330";
  const imported = await addPlace({ name: "Import Park", lat: 37.76, lng: -122.44, typeIds: ["dog"], googleFid: IMPORT_FID, googlePlaceId: "ChIJE2eImport" });
  const importRow = await placeRow(db, "id = 'p-import'", []);
  check("a place imported with the same Places id is linked, not added again", imported.place?.id === "p-import" && importRow?.google_fid === IMPORT_FID);
  // The steps below count places, so take these out.
  await db.execute({ sql: "delete from places where google_fid in (?, ?)", args: [TWICE_FID, IMPORT_FID] });

  // 8. Back to the first place: now matched by its stored link.
  await page.goto(DOLORES, { waitUntil: "domcontentloaded" });
  await panel.getByRole("button", { name: "Fill note" }).waitFor({ timeout: 20_000 });
  check("a linked place is recognised on the next visit", true);

  // 9. Pages that are not a single place.
  await page.goto("https://www.google.com/maps/@37.7749,-122.4194,13z", { waitUntil: "domcontentloaded" });
  await panel.getByText("Open one of your lists").waitFor({ timeout: 20_000 });
  check("shows a hint on map pages without a place", true);

  // 10. Update every note in a list at once. Three more places in the app,
  //     not linked to Google yet: two match places in the lists by name.
  for (const [id, name, lat, lng, types, ratings] of [
    ["p-alamo", "Alamo Square Park", 37.7764, -122.4346, ["dog"], [["dog-grass", 4], ["dog-space", 5]]],
    ["p-duboce", "Duboce Park", 37.7692, -122.4337, ["baby"], [["baby-playground", 4]]],
    ["p-lafayette", "Lafayette Park", 37.7915, -122.4276, ["baby"], [["baby-paths", 5]]],
  ]) {
    await db.execute({
      sql: "insert into places (id, name, lat, lng, source, created_at, updated_at) values (?, ?, ?, ?, 'manual', ?, ?)",
      args: [id, name, lat, lng, now, now],
    });
    for (const t of types) await db.execute({ sql: "insert into place_type_tags (place_id, type_id) values (?, ?)", args: [id, t] });
    for (const [c, v] of ratings) {
      await db.execute({ sql: "insert into ratings (place_id, criterion_id, value, updated_at) values (?, ?, ?, ?)", args: [id, c, v, now] });
    }
  }
  const fakeNotes = (id) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}"), `fakeList:${id}`);
  const fakeSaves = (id) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]").length, `fakeListSaves:${id}`);
  const summaryOf = (p, list) =>
    p.locator("#maps-enhancement-suite .panel .summary").filter({ hasText: `${list} ·` }).first();

  await page.goto(DOG_LIST_URL, { waitUntil: "domcontentloaded" });
  const updateButton = panel.getByRole("button", { name: "Update all notes in this list" });
  await updateButton.waitFor({ timeout: 20_000 });
  check("finds the list on the page", (await panel.innerText()).includes("📋 Dog parks"));
  await page.waitForFunction(
    () => document.getElementById("maps-enhancement-suite")?.shadowRoot?.querySelector('button.chip[aria-pressed="true"]')?.textContent === "🐕 Dog parks",
    null,
    { timeout: 5_000 },
  ).catch(() => {});
  check(
    "picks the type whose list name matches the list",
    (await panel.locator('button.chip[aria-pressed="true"]').innerText()) === "🐕 Dog parks",
  );
  await page.screenshot({ path: path.join(shots, "7-list.png") });
  await updateButton.click();
  await summaryOf(page, "Dog parks").waitFor({ timeout: 90_000 });
  const dogSummary = await summaryOf(page, "Dog parks").innerText();
  await page.screenshot({ path: path.join(shots, "8-list-updated.png") });
  const dogNotes = await fakeNotes("E2eDogParks");
  check(
    "fills each note and keeps the person's own text",
    dogNotes["Mission Dolores Park"] === `${dogListBlock}\nBring water.`,
    JSON.stringify(dogNotes["Mission Dolores Park"]),
  );
  check("an unrated place says so", dogNotes["Corona Heights Dog Run"] === "🌙 Maps Enhancement Suite · not rated yet", JSON.stringify(dogNotes["Corona Heights Dog Run"]));
  check("a place loaded by scrolling the list is updated too", "Duboce Park" in dogNotes);
  check("a place not in the app is left alone", !("Golden Gate Park" in dogNotes));
  const alamo = await placeRow(db, "id = 'p-alamo'", []);
  check("a clear match is linked on the way", alamo?.google_fid === ALAMO_FID, String(alamo?.google_fid));
  check("and its note filled", dogNotes["Alamo Square"]?.startsWith("🐕 🌕") ?? false, JSON.stringify(dogNotes["Alamo Square"]));
  check(
    "the summary counts updated, linked and skipped places",
    /4 updated, 1 skipped/.test(dogSummary) && dogSummary.includes("Golden Gate Park: not in Maps Enhancement Suite") && dogSummary.includes("Linked to the app: Alamo Square, Duboce Park"),
    dogSummary.replace(/\n/g, " | "),
  );
  const savesBefore = await fakeSaves("E2eDogParks");
  await panel.getByRole("button", { name: "Update again" }).click();
  await page.waitForFunction(
    () => /already up to date/.test(document.getElementById("maps-enhancement-suite")?.shadowRoot?.querySelector(".summary")?.textContent ?? ""),
    null,
    { timeout: 90_000 },
  );
  check(
    "running it again changes nothing",
    (await fakeSaves("E2eDogParks")) === savesBefore && /4 already up to date/.test(await summaryOf(page, "Dog parks").innerText()),
  );
  const remembered = await worker.evaluate(async () => (await chrome.storage.local.get("lists")).lists);
  check("the list is remembered for Update all lists", remembered?.dog?.url === "https://www.google.com/maps/@37.77,-122.44,13z/data=!4m3!11m2!2sE2eDogParks!3e3");

  // 11. A list where opening a place hides the list until Back is pressed.
  await page.goto(BABY_LIST_URL, { waitUntil: "domcontentloaded" });
  await panel.getByRole("button", { name: "Update all notes in this list" }).click({ timeout: 20_000 });
  await summaryOf(page, "Baby park").waitFor({ timeout: 90_000 });
  const babySummary = await summaryOf(page, "Baby park").innerText();
  const babyNotes = await fakeNotes("E2eBabyPark");
  check(
    "fills empty notes and notes with text in them",
    babyNotes["Mission Dolores Park"]?.startsWith("👶 🌕🌕🌕🌑🌑 3.0\nStroller paths 3/5\n🌙 Maps Enhancement Suite") &&
      babyNotes["Lafayette Park"]?.startsWith("👶 🌕") &&
      babyNotes["Lafayette Park"]?.endsWith("\nShady benches by the playground.") &&
      babyNotes["Duboce Park"]?.startsWith("👶 🌕"),
    JSON.stringify(babyNotes),
  );
  check("comes back to the list after opening a place", /3 updated\./.test(babySummary) && babySummary.includes("Linked to the app: Lafayette Park"), babySummary.replace(/\n/g, " | "));
  await page.screenshot({ path: path.join(shots, "9-baby-list.png") });

  // 11b. A note Google doesn't save is reported, even with "Saved" still
  //      showing from the note before it.
  await page.goto(SAVE_FAILS_LIST_URL, { waitUntil: "domcontentloaded" });
  await panel.getByRole("button", { name: "Update all notes in this list" }).click({ timeout: 20_000 });
  await summaryOf(page, "Weekend ideas").waitFor({ timeout: 90_000 });
  const failSummary = await summaryOf(page, "Weekend ideas").innerText();
  const failNotes = await fakeNotes("E2eSaveFails");
  check(
    "a note Google didn't save is reported, not counted as updated",
    /1 updated, 1 skipped/.test(failSummary) && /Corona Heights Dog Run: .*didn't see Google save it/.test(failSummary) && Object.keys(failNotes).join() === "Mission Dolores Park",
    failSummary.replace(/\n/g, " | "),
  );

  // 11c. A list opened while the app can't be reached gets its type once the
  //      app answers. The type used last was a different one.
  const pickedChip = () => panel.locator('button.chip[aria-pressed="true"]').innerText();
  const chipBecomes = (text) =>
    page
      .waitForFunction(
        (t) => document.getElementById("maps-enhancement-suite")?.shadowRoot?.querySelector('button.chip[aria-pressed="true"]')?.textContent === t,
        text,
        { timeout: 5_000 },
      )
      .catch(() => {});
  const workingConfig = await worker.evaluate(async () => (await chrome.storage.local.get("config")).config);
  await worker.evaluate(
    (config) => chrome.storage.local.set({ config: { ...config, token: "wrong" }, noteTarget: "baby" }),
    workingConfig,
  );
  await page.goto(DOG_LIST_URL, { waitUntil: "domcontentloaded" });
  const tryAgain = panel.getByRole("button", { name: "Try again" });
  await tryAgain.waitFor({ timeout: 20_000 });
  await worker.evaluate((config) => chrome.storage.local.set({ config }), workingConfig);
  await tryAgain.click();
  await updateButton.waitFor({ timeout: 20_000 });
  await chipBecomes("🐕 Dog parks");
  check("picks the list's type when the app answers late", (await pickedChip()) === "🐕 Dog parks", await pickedChip());

  // 11d. Another list opens in the same tab, without a page load. It has no
  //      type, so the person picks one. Going back picks the first list's
  //      type again. A choice made on a list stays while that list is open.
  const renameList = (title) =>
    page.evaluate((t) => {
      document.querySelector("#list h1").textContent = t;
    }, title);
  await page.goto(DOG_LIST_URL, { waitUntil: "domcontentloaded" });
  await updateButton.waitFor({ timeout: 20_000 });
  await chipBecomes("🐕 Dog parks");
  await renameList("Weekend ideas");
  await panel.getByText('No type\'s Google Maps list is called "Weekend ideas"').waitFor({ timeout: 10_000 });
  await panel.getByRole("button", { name: "👶 Baby park" }).click();
  await chipBecomes("👶 Baby park");
  await renameList("Dog parks");
  await panel.getByText("📋 Dog parks").waitFor({ timeout: 10_000 });
  await chipBecomes("🐕 Dog parks");
  check("picks the list's type again after another list", (await pickedChip()) === "🐕 Dog parks", await pickedChip());
  await panel.getByRole("button", { name: "All types" }).click();
  await panel.getByRole("button", { name: "Reload ratings from the app" }).click();
  await page.waitForTimeout(2500);
  check("keeps the type the person picked for the open list", (await pickedChip()) === "All types", await pickedChip());

  // 12. Update all lists, from the popup: each remembered list in turn.
  await page.evaluate(() => localStorage.removeItem("fakeList:E2eDogParks"));
  const popup2 = await ctx.newPage();
  await popup2.goto(`chrome-extension://${extId}/popup.html`);
  await popup2.locator("#lists li").first().waitFor({ timeout: 5_000 });
  check("the popup lists the remembered lists", (await popup2.locator("#lists").innerText()) === "Baby park\nDog parks");
  const runPage = ctx.waitForEvent("page");
  await popup2.click("#updateAll");
  const listTab = await runPage;
  // Baby park comes first, then the tab moves on to Dog parks, the last
  // list, which then shows how both went.
  await listTab.waitForURL(/E2eDogParks/, { timeout: 120_000 });
  await listTab.waitForFunction(
    () => document.getElementById("maps-enhancement-suite")?.shadowRoot?.querySelectorAll(".summary").length === 2,
    null,
    { timeout: 120_000 },
  );
  const allText = await listTab.locator("#maps-enhancement-suite .panel").innerText();
  check(
    "Update all lists goes through each list and sums them up",
    /Baby park · Done\. 3 already up to date\./.test(allText) && /Dog parks · Done\. 4 updated, 1 skipped\./.test(allText),
    allText.replace(/\n/g, " | "),
  );
  check("and fills the notes again", (await fakeNotes("E2eDogParks"))["Mission Dolores Park"] === `${dogListBlock}\nBring water.`);
  await listTab.screenshot({ path: path.join(shots, "10-all-lists.png") });

  // 13. Add the Dog park places missing from the Dog parks list, from the
  //     list's panel. Dolores, Corona and Alamo are in the list already.
  //     Bernal has only a Places id, Fort Funston and McLaren a feature id
  //     (McLaren is saved to the list in Google but not shown in it), a
  //     search for Glen Park opens a different place, and Stern Grove has
  //     no Google id at all.
  for (const [id, name, fid, placeId] of [
    ["p-bernal", "Bernal Heights Park", null, "ChIJE2eBernal"],
    ["p-funston", "Fort Funston", FUNSTON_FID, null],
    ["p-mclaren", "McLaren Park", MCLAREN_FID, null],
    ["p-glen", "Glen Park", GLEN_FID, null],
    ["p-stern", "Stern Grove", null, null],
  ]) {
    await db.execute({
      sql: "insert into places (id, name, lat, lng, source, google_fid, google_name, google_place_id, created_at, updated_at) values (?, ?, 37.75, -122.45, 'manual', ?, ?, ?, ?, ?)",
      args: [id, name, fid, fid ? name : null, placeId, now, now],
    });
    await db.execute({ sql: "insert into place_type_tags (place_id, type_id) values (?, 'dog')", args: [id] });
  }
  const fakeStore = (p, key, fallback) => p.evaluate(([k, f]) => JSON.parse(localStorage.getItem(k) || f), [key, fallback]);
  await listTab.close();
  await page.goto(DOG_LIST_URL, { waitUntil: "domcontentloaded" });
  const addButton = panel.getByRole("button", { name: "Add missing 🐕 Dog park places" });
  await addButton.waitFor({ timeout: 20_000 });
  await page.screenshot({ path: path.join(shots, "11-add-button.png") });
  await addButton.click();
  await page.waitForURL(/api=1|\/maps\/place\//, { timeout: 30_000 });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(shots, "12-adding.png") });
  const addSummary = panel.locator(".add-summary");
  await addSummary.waitFor({ timeout: 120_000 });
  await page.waitForFunction(
    () => !/Checking the list/.test(document.getElementById("maps-enhancement-suite")?.shadowRoot?.textContent ?? ""),
    null,
    { timeout: 60_000 },
  );
  const addText = await addSummary.innerText();
  await page.screenshot({ path: path.join(shots, "13-added.png") });
  check("adding ends back on the list", page.url() === DOG_LIST_URL, page.url());
  check(
    "the summary counts added, already there and skipped places",
    /2 added, 4 already there, 2 skipped/.test(addText) && addText.includes("Stern Grove: the app has no Google id"),
    addText.replace(/\n/g, " | "),
  );
  check("no place reported missing from the list after adding", !addText.includes("Not showing in the list"), addText.replace(/\n/g, " | "));
  const savedToDog = await fakeStore(page, "fakeSaved:Dog parks", "[]");
  check(
    "places are saved to the list from their own page",
    savedToDog.includes(BERNAL_FID) && savedToDog.includes(FUNSTON_FID),
    JSON.stringify(savedToDog),
  );
  check("a place already checked in the Save menu is left alone", (await fakeStore(page, "fakeUnsaves", "0")) === 0);
  check(
    "a search that opens a different place saves nothing",
    addText.includes("Glen Park: searching Google Maps for it opened a different place") && !savedToDog.includes(GLEN_CANYON_FID),
    addText.replace(/\n/g, " | "),
  );
  check("the list shows the added places", (await panel.innerText()).includes("Added: Bernal Heights Park, Fort Funston"));
  const bernal = await placeRow(db, "id = 'p-bernal'", []);
  check("a place opened by its Places id gets linked to Google's feature id", bernal?.google_fid === BERNAL_FID, String(bernal?.google_fid));
  const clicksBefore = await fakeStore(page, "fakeSaveClicks", "0");
  await panel.getByRole("button", { name: "Close" }).click();
  await addButton.click();
  await addSummary.waitFor({ timeout: 60_000 });
  check(
    "adding again opens nothing",
    page.url() === DOG_LIST_URL && /No places to add|6 already there/.test(await addSummary.innerText()) && (await fakeStore(page, "fakeSaveClicks", "0")) === clicksBefore,
    (await addSummary.innerText()).replace(/\n/g, " | "),
  );

  // 14. From the popup, for a type whose list doesn't exist in Google yet:
  //     it makes the list from a place's Save menu. Baker Beach comes
  //     first and gets Google's short menu, where every list of yours looks
  //     missing. The list must not be made from there.
  await db.execute(
    "insert into place_types (id, name, emoji, color, sort, google_list_name, note_shows_ratings) values ('picnic', 'Picnic spot', '🧺', '#c05621', 9, 'Picnic spots', false)",
  );
  for (const [id, name, fid] of [
    ["p-baker", "Baker Beach", BAKER_FID],
    ["p-crissy", "Crissy Field", CRISSY_FID],
  ]) {
    await db.execute({
      sql: "insert into places (id, name, lat, lng, source, google_fid, google_name, created_at, updated_at) values (?, ?, 37.8, -122.47, 'manual', ?, ?, ?, ?)",
      args: [id, name, fid, name, now, now],
    });
    await db.execute({ sql: "insert into place_type_tags (place_id, type_id) values (?, 'picnic')", args: [id] });
  }
  const popup3 = await ctx.newPage();
  await popup3.goto(`chrome-extension://${extId}/popup.html`);
  await popup3.locator('#addType option[value="picnic"]').waitFor({ state: "attached", timeout: 10_000 });
  await popup3.selectOption("#addType", "picnic");
  check("the popup explains it will check each place's Save menu", (await popup3.textContent("#addHint"))?.includes("hasn't seen a list") ?? false);
  await popup3.check("#addCreate");
  await popup3.screenshot({ path: path.join(shots, "14-popup-add.png") });
  const addTabPromise = ctx.waitForEvent("page");
  await popup3.click("#addPlaces");
  const addTab = await addTabPromise;
  const addTabSummary = addTab.locator("#maps-enhancement-suite .panel .add-summary");
  await addTabSummary.waitFor({ timeout: 60_000 });
  const createdText = await addTabSummary.innerText();
  await addTab.screenshot({ path: path.join(shots, "15-list-made.png") });
  check(
    "makes the missing list and adds the place to it",
    /1 added, 1 skipped/.test(createdText) && createdText.includes('Made the list "Picnic spots"') &&
      (await fakeStore(addTab, "fakeLists", "[]")).includes("Picnic spots") &&
      (await fakeStore(addTab, "fakeSaved:Picnic spots", "[]")).includes(CRISSY_FID),
    createdText.replace(/\n/g, " | "),
  );
  check(
    "a Save menu without your lists is left alone, and no list is made from it",
    createdText.includes("Baker Beach: Google's Save menu showed only its built-in lists") &&
      (await fakeStore(addTab, "fakeLists", "[]")).filter((t) => t === "Picnic spots").length === 1 &&
      !(await fakeStore(addTab, "fakeSaved:Picnic spots", "[]")).includes(BAKER_FID),
    JSON.stringify(await fakeStore(addTab, "fakeLists", "[]")),
  );
} catch (err) {
  check("test run finished without errors", false, err.message);
} finally {
  await ctx?.close().catch(() => {});
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {}
  }
  await pgServer?.stop().catch(() => {});
  await pg?.close().catch(() => {});
  // The browser profile is large and only useful during the run.
  rmSync(path.join(work, "profile"), { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed. Screenshots: ${shots}`);
process.exit(failed.length ? 1 : 0);
