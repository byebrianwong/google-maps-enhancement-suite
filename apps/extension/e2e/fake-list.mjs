// A stand-in for one of your saved lists in Google Maps, for the e2e test.
//
// The real list page only exists when signed in, so the test serves this
// page at a Google Maps address instead, and the extension runs on it as it
// would on the real one. It has what list-page.ts relies on, with class
// names that mean nothing, like Google's.
//
// Notes work as they do on a real list (checked signed in, December 2026):
// each place has a text box labelled "Note", hidden behind an "Add note"
// button while it is empty. There is no Done button. Half a second after the
// text changes, a line at the bottom of the list says "Saving…", and then
// "Saved" for a few seconds. A hidden message for screen readers keeps
// saying "Saved" all along, and so does a button in the left menu. The list's
// description is a text box too.
//
// `openPlace` is what opening a place does: "beside" shows it next to the
// list, as the real page does in a wide window. "replace" shows it in place
// of the list until you press Back, in case a narrow window does that (not
// checked).
//
// An item with `saveFails` never gets saved, and the page doesn't say so.
//
// Saved notes are kept in localStorage under "fakeList:<id>", and every
// save is counted in "fakeListSaves:<id>", so the test can check them and
// they survive a reload.
//
// fakePlacePage() below stands in for a place's own page, with the Save
// button and the menu of lists it opens. A place saved to a list from there
// is added to "fakeListAdded:<list title>", and the list page shows it.

export function fakeListPage({ id, title, openPlace, items }) {
  const config = JSON.stringify({ id, title, openPlace, items });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title} - Google Maps</title>
<style>
  body { margin: 0; font: 14px/1.4 system-ui, sans-serif; display: flex; height: 100vh; }
  .k1 { width: 408px; height: 100vh; overflow-y: auto; border-right: 1px solid #ddd; }
  .k2 { width: 360px; padding: 12px; border-right: 1px solid #ddd; }
  .k3 { display: flex; gap: 12px; align-items: center; width: 100%; text-align: left; background: none; border: 0; padding: 12px; cursor: pointer; }
  .k3 img { width: 64px; height: 64px; background: #9c9; border-radius: 8px; }
  .k4 { padding: 0 12px 12px 88px; }
  .k4 textarea { width: 100%; box-sizing: border-box; font: inherit; }
  .k5 { position: sticky; bottom: 0; margin: 0; padding: 12px; background: #fff; }
  .k6 { height: 520px; } /* tall enough that the list scrolls, so later places load on scroll */
</style></head>
<body>
<button>Saved</button>
<div class="k1" id="scroller"><div role="main" aria-label="${title}" id="list"></div></div>
<script>
const config = ${config};
config.items = [...config.items, ...JSON.parse(localStorage.getItem("fakeListAdded:" + config.title) || "[]")];
const NOTES = "fakeList:" + config.id;
const SAVES = "fakeListSaves:" + config.id;
const listUrl = location.href;
const read = (key, fallback) => JSON.parse(localStorage.getItem(key) || fallback);
const notes = () => read(NOTES, "{}");
function noteOf(item) { const saved = notes(); return item.name in saved ? saved[item.name] : item.note || ""; }
function save(item, value) {
  localStorage.setItem(NOTES, JSON.stringify({ ...notes(), [item.name]: value }));
  localStorage.setItem(SAVES, JSON.stringify([...read(SAVES, "[]"), item.name]));
}
function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null) el.append(c);
  return el;
}

const list = document.getElementById("list");
const scroller = document.getElementById("scroller");
list.append(
  h("div", { class: "k6" }, [
    h("h1", {}, config.title),
    h("div", {}, "Private · " + config.items.length + " places"),
    h("textarea", { "aria-label": "List description", maxlength: "400" }),
    h("button", {}, "Share"),
  ]),
);
const rows = h("div");
const saveLine = h("p", { class: "k5", hidden: "" }, h("span", {}, "Saved"));
list.append(rows, saveLine, h("div", { "aria-live": "polite", style: "position: absolute; left: -9999px" }, "Saved"));

// Saves a note the way Google does, shortly after typing stops.
let hideLine;
function saveSoon(item, box) {
  clearTimeout(item.timer);
  item.timer = setTimeout(() => {
    if (item.saveFails) return;
    clearTimeout(hideLine);
    saveLine.firstChild.textContent = "Saving…";
    saveLine.hidden = false;
    setTimeout(() => {
      save(item, box.value);
      saveLine.firstChild.textContent = "Saved";
      hideLine = setTimeout(() => (saveLine.hidden = true), 6000);
    }, 500);
  }, 500);
}

// Like Google, the list shows a few places and adds more as you scroll.
let shown = 0;
function showMore() {
  for (const item of config.items.slice(shown, shown + 3)) rows.append(...itemRows(item));
  shown = Math.min(shown + 3, config.items.length);
}
scroller.addEventListener("scroll", () => {
  if (shown < config.items.length && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 20) {
    setTimeout(showMore, 400);
  }
});

function card(item) {
  return h("button", { class: "k3", onclick: () => openPlace(item) }, [
    h("img", { alt: "", src: "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" }),
    h("div", {}, [h("div", {}, item.name), h("div", {}, "4.6 ★ (1,234)"), h("div", {}, "Park")]),
  ]);
}

function itemRows(item) {
  const box = h("textarea", { "aria-label": "Note", maxlength: "4000", rows: "3", oninput: () => saveSoon(item, box) });
  box.value = noteOf(item);
  const addNote = h("button", { "aria-label": "Add note", onclick: () => { addNote.hidden = true; box.hidden = false; box.focus(); } }, "+ Note");
  addNote.hidden = box.value !== "";
  box.hidden = box.value === "";
  return [h("div", {}, [card(item), addNote, h("button", { "aria-label": "Delete" }, "✕")]), h("div", { class: "k4" }, box)];
}

// Opening a place changes the address the way Google Maps does, without
// loading a new page.
let placePanel = null;
function openPlace(item) {
  history.pushState({}, "", item.url);
  placePanel?.remove();
  placePanel = h("div", { role: "main", "aria-label": item.name, class: "k2" }, [
    config.openPlace === "replace" ? h("button", { "aria-label": "Back", onclick: () => history.back() }, "←") : null,
    h("h1", {}, item.name),
  ]);
  if (config.openPlace === "replace") scroller.style.display = "none";
  document.body.append(placePanel);
}
addEventListener("popstate", () => {
  if (location.href !== listUrl) return;
  placePanel?.remove();
  placePanel = null;
  scroller.style.display = "";
});

showMore();
</script>
</body></html>`;
}

// A place's own page, as a Maps search that finds one place opens it.
// Like Google, it changes the address to the place's full address with its
// feature id once it loads. Its Save button opens a menu of your lists,
// each a menuitemcheckbox, and a "New list" item that asks for a name.
// Pressing a list saves the place to it, says "Saved in <list>", and
// relabels the button "Saved". Escape closes the menu.
//
// With `shortMenu`, the menu has only Google's built-in lists and no list
// sizes, as real Google Maps sometimes shows it.
//
// Lists are kept in localStorage under "fakeLists" (titles), and the places
// saved to each under "fakeSaved:<title>" (feature ids).
export function fakePlacePage({ name, url, fid, savedIn = [], shortMenu = false }) {
  const config = JSON.stringify({ name, url, fid, savedIn, shortMenu });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${name} - Google Maps</title>
<style>
  body { margin: 0; font: 14px/1.4 system-ui, sans-serif; }
  .q1 { width: 408px; padding: 12px; border-right: 1px solid #ddd; height: 100vh; box-sizing: border-box; }
  .q2 { display: flex; gap: 8px; }
  .q3 { position: fixed; left: 420px; top: 80px; width: 280px; background: #fff; border: 1px solid #ccc; padding: 8px; }
  .q4 { padding: 6px; cursor: pointer; }
  .q5 { position: fixed; bottom: 16px; left: 16px; background: #333; color: #fff; padding: 8px 12px; }
</style></head>
<body>
<div role="main" aria-label="${name}" class="q1" id="panel"></div>
<div role="status" aria-live="polite" class="q5" id="toast" hidden></div>
<script>
const config = ${config};
history.replaceState({}, "", config.url);
const read = (key, fallback) => JSON.parse(localStorage.getItem(key) || fallback);
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
if (!localStorage.getItem("fakeLists")) write("fakeLists", ["Favorites", "Want to go", "Dog parks", "Baby park"]);
// A place that starts out saved to a list. The list page shows it only
// once this page has loaded, so the test can have a place that the list
// didn't show but the Save menu says is in it.
for (const title of config.savedIn) {
  const saved = read("fakeSaved:" + title, "[]");
  if (saved.includes(config.fid)) continue;
  write("fakeSaved:" + title, [...saved, config.fid]);
  write("fakeListAdded:" + title, [...read("fakeListAdded:" + title, "[]"), { name: config.name, url: config.url }]);
}
const isSaved = (title) => read("fakeSaved:" + title, "[]").includes(config.fid);
const anySaved = () => read("fakeLists", "[]").some(isSaved);
function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null) el.append(c);
  return el;
}
const panel = document.getElementById("panel");
const saveButton = h("button", { onclick: () => openMenu() });
function labelSave() {
  const label = anySaved() ? "Saved" : "Save";
  saveButton.setAttribute("aria-label", label);
  saveButton.textContent = label;
}
labelSave();
panel.append(
  h("h1", {}, config.name),
  h("div", {}, "4.6 ★ · Park"),
  h("div", { class: "q2" }, [h("button", { "aria-label": "Directions" }, "Directions"), saveButton, h("button", { "aria-label": "Share" }, "Share")]),
);

let menu = null;
function closeMenu() { menu?.remove(); menu = null; }
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.hidden = false;
}
function saveTo(title) {
  write("fakeSaved:" + title, [...read("fakeSaved:" + title, "[]"), config.fid]);
  write("fakeListAdded:" + title, [...read("fakeListAdded:" + title, "[]"), { name: config.name, url: config.url }]);
  write("fakeSaveClicks", read("fakeSaveClicks", "0") + 1);
  labelSave();
  toast("Saved in " + title);
}
function openMenu() {
  closeMenu();
  menu = h("div", { role: "menu", "aria-label": "Save in your lists", class: "q3" });
  const titles = read("fakeLists", "[]").filter((t) => !config.shortMenu || ["Favorites", "Want to go"].includes(t));
  for (const title of titles) {
    const size = read("fakeSaved:" + title, "[]").length;
    const item = h("div", { role: "menuitemcheckbox", "aria-checked": String(isSaved(title)), class: "q4" }, [
      h("div", {}, title),
      h("div", {}, config.shortMenu ? "Private" : "Private · " + size + " places"),
    ]);
    item.addEventListener("click", () => {
      if (isSaved(title)) {
        // Unchecking takes the place out of the list. The test fails if
        // the extension ever does this.
        write("fakeSaved:" + title, read("fakeSaved:" + title, "[]").filter((f) => f !== config.fid));
        write("fakeUnsaves", read("fakeUnsaves", "0") + 1);
        item.setAttribute("aria-checked", "false");
      } else {
        saveTo(title);
        item.setAttribute("aria-checked", "true");
      }
    });
    menu.append(item);
  }
  menu.append(h("div", { role: "menuitem", class: "q4", onclick: newList }, "+ New list"));
  document.body.append(menu);
}
function newList() {
  closeMenu();
  const box = h("input", { "aria-label": "List name", placeholder: "List name" });
  const dialog = h("div", { role: "dialog", "aria-label": "New list", class: "q3" }, [
    h("div", {}, "New list"),
    box,
    h("button", { onclick: () => dialog.remove() }, "Cancel"),
    h("button", {
      onclick: () => {
        const title = box.value.trim();
        if (!title) return;
        write("fakeLists", [...read("fakeLists", "[]"), title]);
        dialog.remove();
        saveTo(title);
      },
    }, "Create"),
  ]);
  document.body.append(dialog);
  box.focus();
}
</script>
</body></html>`;
}
