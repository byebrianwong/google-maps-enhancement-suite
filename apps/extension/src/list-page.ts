// Reads and drives a saved list that is open in Google Maps, so the note of
// every place in it can be updated in one go (see bulk.ts). Also saves a
// place to a list from the place's own page (see add-to-list.ts).
//
// Google's page is not a stable interface. Its class names are generated and
// change without notice, so nothing here uses them. This file goes by what
// the page tells a screen reader and shows a person:
//
// - the side panel is role="main", and its heading is the list's name
// - each place in the list is a button showing its name and details on
//   several lines, usually with a photo
// - the place's note comes after that button: a text box labelled "Note",
//   or an "Add note" button that opens one while the note is empty
// - there is no Done button. Google saves a note by itself about half a
//   second after its text changes. A line at the bottom of the list says
//   "Saving…", then "Saved". So filling a note is saving it
//
// The notes part was checked on a real list, signed in, in December 2026.
// The button labels are Google's English ones. Every assumption about
// Google's list page is in this file, so a change on Google's side has one
// place to fix. describePage() copies what this file sees, for a bug report.

import {
  LIKELY_MIN_SIMILARITY,
  mergeNote,
  nameSimilarity,
  normalizeName,
  parseGoogleMapsUrl,
  sameName,
  type GooglePlaceRef,
} from "@repo/core";
import { deepActiveElement, isSearchBox, readValue, writeValue } from "./fields";

export type ListPanel = { root: HTMLElement; title: string };

export type ListItem = {
  name: string;
  card: HTMLElement; // the place's button in the list
  controls: HTMLElement[]; // its note box, or the button that opens one
  next: HTMLElement | null; // the next place's button: this place's part of the list ends there
  href: string | null; // a link to the place, if the list has one
};

const CLICKABLE = 'button, [role="button"], a[href]';
const TEXT_BOX = 'textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
const NOTE_LABEL = /^((add|edit)( (a|your))? )?notes?\b/i;
const SAVE_LINE = /^\s*(saving|saved)\W*$/i;
const BACK_LABEL = /^back$/i;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Checks `test` until it gives something, or gives up after `ms`.
export async function waitFor<T>(test: () => T | null | undefined | false, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const value = test();
    if (value) return value;
    if (Date.now() >= end) return null;
    await sleep(150);
  }
}

// ---- finding the list --------------------------------------------------------

// The list open in the side panel, if there is one: the panel with the most
// note boxes. A place's own panel is never a list.
export function findListPanel(): ListPanel | null {
  const openPlace = parseGoogleMapsUrl(location.href)?.name;
  let best: ListPanel | null = null;
  let bestCount = 0;
  for (const root of document.querySelectorAll<HTMLElement>('[role="main"]')) {
    if (!visible(root)) continue;
    const title = panelTitle(root);
    if (openPlace && sameName(title, openPlace)) continue;
    const count = noteControls(root).length;
    if (count > bestCount) {
      best = { root, title };
      bestCount = count;
    }
  }
  return best;
}

// The same list again, in case Google drew it anew or hid it.
export function refreshPanel(panel: ListPanel): ListPanel | null {
  if (visible(panel.root) && panelTitle(panel.root) === panel.title && noteControls(panel.root).length > 0) return panel;
  const fresh = findListPanel();
  return fresh && (!panel.title || sameName(fresh.title, panel.title)) ? fresh : null;
}

// A guess from the address alone, used only to explain why nothing was found.
export function looksLikeListUrl(href: string): boolean {
  return /\/maps\/placelists\/|!11m\d/.test(href);
}

function panelTitle(root: HTMLElement): string {
  const heading = root.querySelector<HTMLElement>('h1, [role="heading"][aria-level="1"]');
  return (heading && lines(heading)[0]) || root.getAttribute("aria-label")?.trim() || "";
}

// ---- the places in the list --------------------------------------------------

// The places in the list as it is drawn now, top to bottom. Each note box
// belongs to the place button that comes before it on the page.
export function listItems(panel: ListPanel): ListItem[] {
  const notes = noteControls(panel.root);
  if (notes.length === 0) return [];
  const tokens = [
    ...placeButtons(panel.root, panel.title, notes).map((el) => ({ el, note: false })),
    ...notes.map((el) => ({ el, note: true })),
  ].sort((a, b) => (a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));

  const items: ListItem[] = [];
  let pending: HTMLElement[] = [];
  for (const { el, note } of tokens) {
    if (!note) {
      pending.push(el);
      continue;
    }
    if (pending.length > 0) {
      const card = pickCard(pending);
      const name = placeName(card);
      if (name) items.push({ name, card, controls: [el], next: null, href: placeHref(card) });
      pending = [];
    } else {
      items.at(-1)?.controls.push(el);
    }
  }
  items.forEach((item, i) => (item.next = items[i + 1]?.card ?? null));
  return items;
}

// The place called `name`, nearest to where it was in the list.
export function findItem(panel: ListPanel, name: string, index: number): ListItem | null {
  const found = listItems(panel)
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => sameName(item.name, name))
    .sort((a, b) => Math.abs(a.i - index) - Math.abs(b.i - index));
  return found[0]?.item ?? null;
}

// Google adds places to a long list as you scroll it. This scrolls to the
// end until no more appear.
export async function loadWholeList(panel: ListPanel, stop: () => boolean): Promise<ListItem[]> {
  let items = listItems(panel);
  for (let tries = 0, unchanged = 0; tries < 100 && unchanged < 3 && !stop(); tries++) {
    const box = items.length > 0 ? scroller(items[items.length - 1].card) : null;
    if (!box) break;
    box.scrollTop = box.scrollHeight;
    await sleep(700);
    const now = listItems(panel);
    unchanged = now.length > items.length ? 0 : unchanged + 1;
    items = now;
  }
  return items;
}

function noteControls(root: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(`${TEXT_BOX}, ${CLICKABLE}`)) {
    if (found.at(-1)?.contains(el)) continue;
    // The list's description is a text box too, so the label has to match.
    if (!NOTE_LABEL.test(labelOf(el))) continue;
    if (el.matches(TEXT_BOX) ? el.checkVisibility() : visible(el)) found.push(el);
  }
  return found;
}

// Buttons that could be a place: text on two or more lines, or a photo or
// heading. The outermost one counts when they are nested.
function placeButtons(root: HTMLElement, title: string, notes: HTMLElement[]): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(CLICKABLE)) {
    if (found.at(-1)?.contains(el) || notes.includes(el) || !visible(el)) continue;
    const text = lines(el);
    if (text.length === 0 || NOTE_LABEL.test(text[0])) continue;
    if (text.length < 2 && !el.querySelector(`img, ${HEADING}`)) continue;
    if (title && sameName(text[0], title)) continue; // the list's own header
    found.push(el);
  }
  return found;
}

// Other buttons can sit between two notes, such as the list's header before
// the first place. The place shows the most lines (name, rating, kind of
// place); on a tie, the one closest to the note wins.
function pickCard(candidates: HTMLElement[]): HTMLElement {
  let best = candidates[0];
  let bestLines = lines(best).length;
  for (const el of candidates.slice(1)) {
    const n = lines(el).length;
    if (n >= bestLines) {
      best = el;
      bestLines = n;
    }
  }
  return best;
}

function placeName(card: HTMLElement): string {
  const heading = card.querySelector<HTMLElement>(HEADING);
  return (heading && lines(heading)[0]) || lines(card)[0] || card.getAttribute("aria-label")?.trim() || "";
}

function placeHref(card: HTMLElement): string | null {
  const selector = 'a[href*="/maps/place/"]';
  return (card.closest<HTMLAnchorElement>(selector) ?? card.querySelector<HTMLAnchorElement>(selector))?.href ?? null;
}

function scroller(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el && el !== document.body; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight + 4) return el;
  }
  return null;
}

// ---- opening a place -------------------------------------------------------

// Reads Google's id for a place in the list: from its link if it has one,
// else by opening the place and reading the address bar. "other place"
// means a different place opened, so the list was read wrong.
export async function readPlaceRef(item: ListItem): Promise<GooglePlaceRef | "other place" | null> {
  const fromLink = item.href ? parseGoogleMapsUrl(item.href) : null;
  if (fromLink?.fid) return fromLink;
  const isThis = (ref: GooglePlaceRef | null) =>
    !!ref && (sameName(ref.name, item.name) || nameSimilarity(ref.name, item.name) >= LIKELY_MIN_SIMILARITY);

  const before = parseGoogleMapsUrl(location.href);
  if (before?.fid && isThis(before)) return before;
  press(item.card);
  const opened = await waitFor(() => {
    const ref = parseGoogleMapsUrl(location.href);
    return ref?.fid && ref.fid !== before?.fid ? ref : null;
  }, 8000);
  if (!opened) return null;
  return isThis(opened) ? opened : "other place";
}

// After opening a place, gets back to the list. Google may show the list
// beside the place, or in its place with a Back button.
export async function backToList(panel: ListPanel): Promise<ListPanel | null> {
  const ready = () => refreshPanel(panel);
  const now = ready();
  if (now) return now;
  const back = [...document.querySelectorAll<HTMLElement>(CLICKABLE)].find((el) => BACK_LABEL.test(labelOf(el)) && visible(el));
  if (back) {
    press(back);
    const found = await waitFor(ready, 4000);
    if (found) return found;
  }
  history.back();
  return waitFor(ready, 8000);
}

// ---- writing a note --------------------------------------------------------

export type NoteOutcome = "updated" | "unchanged" | { problem: string };

// Puts `block` at the top of the place's note, keeping the person's own text
// below it, and waits for Google to save it.
export async function updateNote(panel: ListPanel, item: ListItem, index: number, block: string): Promise<NoteOutcome> {
  if (noteHas(panel, item, block)) return "unchanged";
  const field = await openNote(panel, item);
  if (!field) return { problem: "couldn't open its note" };

  const existing = readValue(field);
  const text = mergeNote(existing, block);
  if (text === existing) {
    field.blur();
    return "unchanged";
  }
  // Going over Google's limit could cut off the end of the person's text,
  // and it would be saved like that.
  if (field instanceof HTMLTextAreaElement && field.maxLength > 0 && text.length > field.maxLength) {
    field.blur();
    return { problem: `its note would be longer than Google allows (${field.maxLength} characters), so it was left alone` };
  }
  const save = await savedAfter(panel.root, () => writeValue(field, text));
  field.blur();
  if (save === "not started") return { problem: "filled its note, but didn't see Google save it. Check that it saved." };
  if (save === "not finished") return { problem: "filled its note, but Google didn't finish saving it. Check that it saved." };
  const kept = await waitFor(() => {
    const now = refreshPanel(panel);
    const fresh = now && findItem(now, item.name, index);
    return !!now && !!fresh && noteHas(now, fresh, block);
  }, 2000);
  return kept ? "updated" : { problem: "Google saved its note, but the note on the page isn't what was filled in. Check it." };
}

// Makes a change and waits for Google to save it. "Saved" can still be
// showing from the note before, so it only counts after a "Saving…".
async function savedAfter(root: HTMLElement, change: () => void): Promise<"saved" | "not started" | "not finished"> {
  let started = false;
  let finished = false;
  const look = () => {
    const line = saveLine(root);
    if (line === "saving") started = true;
    else if (line === "saved" && started) finished = true;
  };
  // "Saving…" shows for about half a second. Chrome slows down timers in
  // background tabs to one a second, so a timer alone could miss it.
  const watcher = new MutationObserver(look);
  watcher.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
  change();
  await waitFor(() => started, 4000);
  if (started) await waitFor(() => finished, 10_000);
  watcher.disconnect();
  return finished ? "saved" : started ? "not finished" : "not started";
}

// What the line at the bottom of the list says, if it is showing. Text in
// buttons and text boxes is something else.
function saveLine(root: HTMLElement): "saving" | "saved" | null {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let line: "saving" | "saved" | null = null;
  while (texts.nextNode()) {
    const text = SAVE_LINE.exec(texts.currentNode.nodeValue ?? "");
    const el = texts.currentNode.parentElement;
    if (!text || !el || el.closest(`${CLICKABLE}, ${TEXT_BOX}`) || !visible(el)) continue;
    if (text[1].toLowerCase() === "saving") return "saving"; // wins over a "Saved" meant for screen readers
    line = "saved";
  }
  return line;
}

async function openNote(panel: ListPanel, item: ListItem): Promise<HTMLElement | null> {
  const box = item.controls.find((el) => el.matches(TEXT_BOX) && el.isConnected);
  if (box) {
    press(box);
    box.focus();
    return box;
  }
  press(item.controls[0]);
  return waitFor(() => openedEditor(panel, item), 3000);
}

// The text box that opened for this place: the focused one, or one that
// appeared in its part of the list or in a dialog.
function openedEditor(panel: ListPanel, item: ListItem): HTMLElement | null {
  const active = deepActiveElement();
  if (active instanceof HTMLElement && active.matches(TEXT_BOX) && !isSearchBox(active)) return active;
  const range = itemRange(panel, item);
  for (const el of document.querySelectorAll<HTMLElement>(TEXT_BOX)) {
    if (!el.checkVisibility()) continue;
    if (el.closest('[role="dialog"]') || range?.intersectsNode(el)) return el;
  }
  return null;
}

// Whether the place's note on the page already holds `block`. Spaces and
// line breaks don't count, because the page may draw lines as separate
// elements.
function noteHas(panel: ListPanel, item: ListItem, block: string): boolean {
  const range = itemRange(panel, item);
  if (!range) return false;
  const want = block.replace(/\s+/g, "");
  const texts = [range.toString()];
  // A text box's value is not part of the page's text.
  for (const box of panel.root.querySelectorAll("textarea")) if (range.intersectsNode(box)) texts.push(box.value);
  return texts.some((t) => t.replace(/\s+/g, "").includes(want));
}

// The part of the list from this place's button up to the next place.
function itemRange(panel: ListPanel, item: ListItem): Range | null {
  if (!item.card.isConnected || !panel.root.contains(item.card)) return null;
  const range = document.createRange();
  range.setStartBefore(item.card);
  if (item.next?.isConnected && panel.root.contains(item.next)) range.setEndBefore(item.next);
  else range.setEnd(panel.root, panel.root.childNodes.length);
  return range;
}

// A visible button with this label, as close to the field as possible but
// in the same panel or dialog: a place open beside the list has a "Save"
// button of its own, for saving the place to a list.
function buttonNear(field: HTMLElement, label: RegExp): HTMLElement | null {
  const limit = field.closest('[role="dialog"], [role="main"]') ?? document.body;
  for (let el = field.parentElement; el; el = el.parentElement) {
    for (const b of el.querySelectorAll<HTMLElement>(CLICKABLE)) {
      if (label.test(labelOf(b)) && visible(b)) return b;
    }
    if (el === limit) break;
  }
  return null;
}

// ---- saving a place to a list ------------------------------------------------
//
// Adding places to a list happens on each place's own page (see
// add-to-list.ts). What this part relies on:
//
// - the place's panel is role="main" with the place's name as its heading,
//   and has a button labelled "Save" ("Saved in Dog parks" or "Saved 3"
//   once it is in a list)
// - pressing it opens a menu or dialog listing your lists, each one showing
//   whether the place is in it (aria-checked, aria-selected, aria-pressed or
//   a checkbox), and a "New list" button
// - pressing a list saves the place to it. Google then marks the list as
//   checked, shows a message such as "Saved in Dog parks", or relabels the
//   Save button "Saved"
// - "New list" asks for a name in a text box, with a Create button
//
// All of this was checked on real Google Maps, signed in, in December 2026.
// Two rules keep it from doing damage if Google changes something:
//
// - pressing a list that is already checked would take the place out of it,
//   so a list is only pressed when the menu says plainly that the place is
//   not in it
// - Google sometimes shows a short menu with only its five built-in lists.
//   A list of yours then looks missing, and making it would leave you with
//   two of the same name. The full menu gives each list's size ("Private ·
//   22 places") and the short one doesn't, so a list only counts as missing
//   when sizes are shown

export type SaveOutcome = "added" | "created" | "already there" | { problem: string; noList?: boolean };

const SAVE_LABEL = /^saved?\b/i; // "Save", "Saved", "Saved in Dog parks"
const NEW_LIST_LABEL = /^new list$/i;
const CREATE_LABEL = /^(create|save|done)$/i;
const CLOSE_LABEL = /^(close|done|cancel)$/i;
const LIST_SIZE = /\d\s+places?\b/i; // "Private · 22 places"
const POPUP = '[role="menu"], [role="dialog"], [role="listbox"], [role="alertdialog"]';
const OPTION =
  '[role="menuitemcheckbox"], [role="menuitemradio"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="option"], li, label, button, [role="button"]';
const NAME_BOX = `${TEXT_BOX}, input[type="text"], input:not([type])`;
const STATE = '[aria-checked], [aria-selected], [aria-pressed], input[type="checkbox"]';
const MESSAGE = '[role="alert"], [role="status"], [aria-live]';

// The panel of the place that is open, once its page has loaded: the
// address has Google's id and a panel's heading is the place's name.
export async function waitForPlacePage(ms: number): Promise<{ ref: GooglePlaceRef; panel: HTMLElement } | null> {
  return waitFor(() => {
    const ref = parseGoogleMapsUrl(location.href);
    if (!ref?.fid) return null;
    const panel = placePanel(ref.name);
    return panel ? { ref, panel } : null;
  }, ms);
}

function placePanel(name: string): HTMLElement | null {
  for (const root of document.querySelectorAll<HTMLElement>('[role="main"]')) {
    if (!visible(root)) continue;
    const title = panelTitle(root);
    if (title && (sameName(title, name) || nameSimilarity(title, name) >= LIKELY_MIN_SIMILARITY)) return root;
  }
  return null;
}

function saveButton(panel: HTMLElement): HTMLElement | null {
  return [...panel.querySelectorAll<HTMLElement>(CLICKABLE)].find((b) => SAVE_LABEL.test(labelOf(b)) && visible(b)) ?? null;
}

// Saves the open place to the list called `listTitle`. With `create`, a
// list that doesn't exist yet is made first.
export async function saveToList(panel: HTMLElement, listTitle: string, create: boolean): Promise<SaveOutcome> {
  const save = saveButton(panel);
  if (!save) return { problem: "found no Save button on its page" };
  const menu = await openSaveMenu(save);
  if (!menu) return { problem: "pressed Save, but no menu of your lists opened" };

  // Wait for the list, or for proof that the menu is the full one.
  await waitFor(() => listOption(menu, listTitle) || showsListSizes(menu), 3000);
  const option = listOption(menu, listTitle);
  if (!option) {
    if (!showsListSizes(menu)) {
      await closeMenu(menu);
      return { problem: "Google's Save menu showed only its built-in lists, not yours, so it was left alone" };
    }
    if (!create) {
      await closeMenu(menu);
      return { problem: `the Save menu has no list called "${listTitle}"`, noList: true };
    }
    return createList(panel, menu, listTitle, labelOf(save));
  }
  const state = checkedState(option);
  if (state === null) {
    await closeMenu(menu);
    return { problem: "couldn't tell from the Save menu whether it's in the list already, so left it alone" };
  }
  if (state) {
    await closeMenu(menu);
    return "already there";
  }
  const before = labelOf(save);
  press(option);
  const saved = await waitFor(() => savedSign(panel, menu, listTitle, before), 5000);
  await closeMenu(menu);
  return saved ? "added" : { problem: "pressed the list in the Save menu, but saw no sign that it saved. Check the place." };
}

async function openSaveMenu(save: HTMLElement): Promise<HTMLElement | null> {
  const before = new Set(document.querySelectorAll(POPUP));
  press(save);
  return waitFor(() => {
    const popups = [...document.querySelectorAll<HTMLElement>(POPUP)].filter((el) => visible(el));
    // A new menu, or one that was already on the page and now shows lists.
    return popups.find((el) => !before.has(el)) ?? popups.find((el) => el.querySelector(STATE)) ?? null;
  }, 4000);
}

// The menu entry for the list: its first line is the list's name. Of
// several matches (a list item and the checkbox inside it), the one that
// says whether it is checked wins.
function listOption(menu: HTMLElement, listTitle: string): HTMLElement | null {
  const found = [...menu.querySelectorAll<HTMLElement>(OPTION)].filter(
    (el) => visible(el) && (sameName(nameLine(el), listTitle) || sameName(labelOf(el), listTitle)),
  );
  return found.find((el) => el.matches(STATE)) ?? found.find((el) => checkedState(el) !== null) ?? found[0] ?? null;
}

// Whether this is the full menu, with all of the person's lists.
function showsListSizes(menu: HTMLElement): boolean {
  return [...menu.querySelectorAll<HTMLElement>(OPTION)].some((el) => visible(el) && lines(el).slice(1).some((s) => LIST_SIZE.test(s)));
}

// true or false if the entry says whether the place is in that list, null
// if it doesn't say.
function checkedState(option: HTMLElement): boolean | null {
  for (const el of [option, ...option.querySelectorAll<HTMLElement>(STATE)]) {
    if (el instanceof HTMLInputElement && el.type === "checkbox") return el.checked;
    for (const attr of ["aria-checked", "aria-selected", "aria-pressed"]) {
      const value = el.getAttribute(attr);
      if (value === "true") return true;
      if (value === "false") return false;
    }
  }
  return null;
}

// Signs that the place is now saved to the list.
function savedSign(panel: HTMLElement, menu: HTMLElement, listTitle: string, saveLabelBefore: string): boolean {
  if (menu.isConnected && visible(menu)) {
    const option = listOption(menu, listTitle);
    if (option && checkedState(option) === true) return true;
  }
  const want = normalizeName(listTitle);
  for (const el of document.querySelectorAll<HTMLElement>(MESSAGE)) {
    const text = el.innerText ?? "";
    if (/\bsaved\b/i.test(text) && normalizeName(text).includes(want)) return true;
  }
  const save = saveButton(panel);
  return !!save && /^save$/i.test(saveLabelBefore) && /^saved\b/i.test(labelOf(save));
}

async function createList(
  panel: HTMLElement,
  menu: HTMLElement,
  listTitle: string,
  saveLabelBefore: string,
): Promise<SaveOutcome> {
  const newList = [...menu.querySelectorAll<HTMLElement>(OPTION)].find((el) => visible(el) && NEW_LIST_LABEL.test(labelOf(el)));
  if (!newList) {
    await closeMenu(menu);
    return { problem: `the Save menu has no list called "${listTitle}", and no New list button to make one` };
  }
  press(newList);
  const box = await waitFor(() => {
    for (const el of document.querySelectorAll<HTMLElement>(NAME_BOX)) {
      if (isSearchBox(el) || !el.checkVisibility() || panel.contains(el)) continue;
      if (el.closest(POPUP) || deepActiveElement() === el) return el;
    }
    return null;
  }, 4000);
  if (!box) return { problem: "pressed New list, but no box for the list's name opened" };
  writeValue(box, listTitle);
  const createButton = await waitFor(() => buttonNear(box, CREATE_LABEL), 2000);
  if (!createButton) return { problem: "typed the new list's name, but found no Create button" };
  press(createButton);

  // Google may save the place to the new list straight away. If it
  // doesn't, open the menu again and press the new list.
  const dialog = box.closest<HTMLElement>(POPUP) ?? menu;
  if (await waitFor(() => savedSign(panel, dialog, listTitle, saveLabelBefore), 4000)) {
    await closeMenu(dialog);
    return "created";
  }
  await closeMenu(dialog);
  const again = await saveToList(panel, listTitle, false);
  if (again === "added" || again === "already there") return "created";
  if (typeof again === "object" && again.noList) return { problem: `pressed Create, but the list "${listTitle}" didn't appear in the Save menu` };
  return again;
}

async function closeMenu(menu: HTMLElement) {
  if (!menu.isConnected || !visible(menu)) return;
  const close = [...menu.querySelectorAll<HTMLElement>(CLICKABLE)].find((b) => CLOSE_LABEL.test(labelOf(b)) && visible(b));
  if (close) press(close);
  else {
    const target = deepActiveElement() ?? menu;
    for (const type of ["keydown", "keyup"]) {
      target.dispatchEvent(new KeyboardEvent(type, { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, composed: true }));
    }
  }
  await waitFor(() => !menu.isConnected || !visible(menu), 1500);
}

// What saveToList sees on a place's page, for describePage().
function describePlacePage(): string[] {
  const ref = parseGoogleMapsUrl(location.href);
  if (!ref) return [];
  const panel = placePanel(ref.name);
  const save = panel && saveButton(panel);
  const out = [`Place: "${ref.name}", id ${ref.fid ?? "none"}, panel ${panel ? "found" : "not found"}, Save button: ${save ? `"${labelOf(save)}"` : "none"}`];
  for (const menu of document.querySelectorAll<HTMLElement>(POPUP)) {
    if (!visible(menu)) continue;
    const options = [...menu.querySelectorAll<HTMLElement>(OPTION)]
      .filter((el) => visible(el) && lines(el).length > 0)
      .slice(0, 12)
      .map((el) => `${nameLine(el)} [${el.getAttribute("role") ?? el.tagName.toLowerCase()}, checked: ${checkedState(el)}]`);
    out.push(`Open ${menu.getAttribute("role")}: ${options.join(" | ")}`);
  }
  return out;
}

// ---- page helpers ----------------------------------------------------------

// A click as the page sees it. Google's code may listen for any of these.
function press(el: HTMLElement) {
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  const at: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    button: 0,
    clientX: r.left + r.width / 2,
    clientY: r.top + r.height / 2,
  };
  el.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true }));
  el.dispatchEvent(new MouseEvent("mousedown", at));
  el.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }));
  el.dispatchEvent(new MouseEvent("mouseup", at));
  el.click();
}

function visible(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement) || !el.checkVisibility({ visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

// What a screen reader would call it, without icon characters.
function labelOf(el: Element): string {
  const label = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.textContent || "";
  return label.replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

// The first line with a letter or digit in it. In the real Save menu
// (checked Dec 2026), some entries start with an icon drawn as a font
// character on its own line, before the list's name.
function nameLine(el: HTMLElement): string {
  return lines(el).find((s) => /[\p{L}\p{N}]/u.test(s)) ?? "";
}

function lines(el: HTMLElement): string[] {
  return el.innerText
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---- for bug reports -------------------------------------------------------

const KEEP_ATTRIBUTE = /^(role|aria-[\w-]+|placeholder|href|contenteditable|type|tabindex|jsaction|data-[\w-]+)$/;

// What this file sees on the page, to paste into a bug report when it can't
// find the list or its notes, or can't save a place to a list. Class names, styles, images and scripts are
// left out.
export function describePage(): string {
  const panels = [...document.querySelectorAll<HTMLElement>('[role="main"]')];
  const out = [`URL: ${location.href}`, ...describePlacePage(), `Side panels (role="main"): ${panels.length}`];
  for (const [i, root] of panels.entries()) {
    const title = panelTitle(root);
    const items = listItems({ root, title });
    out.push(
      `${i + 1}. "${title}", ${visible(root) ? "visible" : "hidden"}, ${noteControls(root).length} note boxes, ` +
        `${items.length} places: ${items.slice(0, 5).map((it) => it.name).join(" | ")}`,
    );
  }
  const root = findListPanel()?.root ?? panels.find(visible);
  if (root) out.push("", "Panel HTML:", cleanHtml(root));
  return out.join("\n");
}

function cleanHtml(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("script, style").forEach((el) => el.remove());
  copy.querySelectorAll("svg").forEach((el) => el.replaceChildren());
  for (const el of [copy, ...copy.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) if (!KEEP_ATTRIBUTE.test(attr.name)) el.removeAttribute(attr.name);
  }
  const html = copy.outerHTML.replace(/<!---->/g, "");
  return html.length > 80_000 ? `${html.slice(0, 80_000)}\n… (cut)` : html;
}
