# Enhancement Suite for Google Maps (Chrome extension)

The Chrome extension of Maps Enhancement Suite. Its first feature is Park
Picker: it shows your rating for the place open in Google Maps, and writes
your ratings into the notes in your Google Maps lists, a whole list at a
time:

```
🐕 🌕🌕🌕🌕🌗 4.5
👶 🌕🌕🌕🌑🌑 3.0
🌙 Maps Enhancement Suite · last visit Sep 25
Your own note stays here, below the moons.
```

In one type's list, for example your "Dog parks" list, the note can show
that type's score and each rating instead:

```
🐕 🌕🌕🌕🌕🌗 4.5
Grass quality 5/5 · Room to run 4/5
🌙 Maps Enhancement Suite · last visit Sep 25
```

What you rate, and how much each rating counts, is set per type in the web
app: Settings, then the type.

It can also put places into your Google Maps lists: every place of a type
that isn't in that type's list yet is saved to it.

## Install

1. From the repo root: `npm run build:extension`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose `apps/extension/dist`.
4. Click the extension's icon, enter the web app's address as the **App
   URL**, and press **Connect**. A tab opens on the web app. Sign in if it
   asks, then press **Connect** there. The extension takes its token from
   that page, and the page says "Connected". Open the extension's popup
   again to see it working.

   If Connect doesn't work, make a token on the web app's Settings page and
   paste it under **Or paste a token**, then press **Save and test**.

   The extension asks for the `scripting` permission so it can read the
   token from the web app's connect page. It also needs Chrome's permission
   to reach any App URL other than localhost; the popup asks for that.

After changing the code, run the build again and press the reload arrow on
the extension's card in `chrome://extensions`. `npm run dev:extension`
rebuilds on every save.

## Use

### Update a whole list

1. Open one of your lists in Google Maps on a computer (Saved, then the
   list). The panel at the top right shows the list's name.
2. Under **Note for**, check which note to write. If the list's name is a
   type's Google Maps list name (set in the web app's type settings), that
   type is already picked.
3. Press **Update all notes in this list**. Keep the tab in front until
   it's done. Chrome slows down background tabs.

For each place in the list, the extension finds its place in the web app,
fills in the note and waits until Google Maps says it is saved. A note that
already says the same is left alone, so running it again is quick. Places
that aren't linked yet are opened once to read Google's id for them. They
are linked if the name and location match as clearly as the panel's "Looks
like…" suggestion. Anything else is skipped and listed when it's done.
**Stop** stops after the place it is on.

Google Maps puts the places whose notes changed last at the top of the
list, so an update can change the list's order.

### Update all your lists

The extension remembers each list you open whose name is a type's Google
Maps list name. Click the extension's icon and press **Update all lists**.
It opens a tab, goes through each of those lists in turn, and shows how
each went.

### Add missing places to a list

Each type can name its Google Maps list (for example "Dog parks"). To save
every place of that type into the list:

- **From the list:** open the list in Google Maps and press **Add missing
  … places** in the panel.
- **From the popup:** click the extension's icon, pick the type under
  **Add places to a list**, and press **Add missing places**. Tick **Make
  the list in Google Maps if it doesn't exist** for a type whose list you
  haven't made yet.

The extension first reads which places the list already shows. Then one
tab goes to each missing place's own page, presses **Save**, and ticks the
list. It pauses 2.5 seconds between places and 20 seconds after every 10,
so Google doesn't see a fast burst. Keep the tab in front. **Stop** stops
after the place it is on. At the end the tab goes back to the list, checks
that the new places show in it, and lists what happened: added, already
there, and skipped with a reason.

Each place is opened with a Google Maps search, not a direct link. When a
page is opened straight at a place, Google's Save menu shows only its five
built-in lists (Favorites, Want to go and so on), not yours. When a search
lands on one place, the menu shows all of them.

- With a Places id (set when the place was imported with a Google match),
  the search uses it, so it opens that exact place. The place then gets
  linked to Google's feature id on the way.
- With only Google's feature id (linked in the panel), the search is by
  name. Before pressing anything, the extension checks the page shows the
  same feature id. If the search opened a different place, or a list of
  results, that place is skipped with the reason.
- Places with neither are skipped.

If Google's Save menu doesn't say plainly whether the place is in the list,
the extension leaves it alone. Pressing a list that is already ticked would
take the place out of it.

If the Save menu still shows only Google's built-in lists, the place is
skipped. The extension doesn't make a list from that menu, because you may
already have one by that name. It tells the two menus apart by the list
sizes ("22 places"), which only the full menu shows.

### One place by hand

1. Open a place in Google Maps.
2. The panel finds the matching place in the web app.
   - **Link** connects them, the first time only. After that the match uses
     Google's place id.
   - If the place is not in the web app yet, **Add to Maps Enhancement
     Suite** saves it.
3. Under **Note for**, pick the list you are working in. The panel shows the
   exact note it will write.
4. Click into the place's note in your list. Press **Fill note**, or
   **Alt+Shift+M** (change it at `chrome://extensions/shortcuts`).

Google Maps saves the note by itself within a second or so. There is no
Done button. The bottom of the list says "Saving…", then "Saved".

Filling again replaces only the moons block at the top. Anything you wrote
below it is kept. The panel refuses to fill Google's search box.

## How it works

- `src/content.ts` runs on `www.google.com/maps` and draws the panel in a
  shadow root, so Google's styles don't affect it. It reads the open place
  from the page URL (name, location and Google's feature id) and matches it
  to your saved places.
- `src/bulk.ts` updates every note in the open list, one place at a time.
- `src/add-run.ts` (in the background worker) and `src/add-to-list.ts` (on
  the page) add missing places to a list. Which places need adding is
  worked out in `packages/core/src/list-add.ts`.
- `src/list-page.ts` is the only code that reads or clicks Google's pages.
  Google's class names change without notice, so it goes by what a screen
  reader sees: the side panel (`role="main"`), the place buttons, the note
  boxes or "Add note" buttons after them, and the "Saving…"/"Saved" line;
  on a place's page, the Save button, the menu of lists it opens and the
  "New list" button. If Google changes the page, this is the file to fix.
- `src/background.ts` makes every request to the web app (`/api/ext/*`)
  with your token. Requests from the content script would count as coming
  from google.com. It also remembers your lists and runs **Update all
  lists**.
- `src/popup.ts` is the settings page. `src/popup-add.ts` is its "Add
  places to a list" section. Addresses other than localhost ask
  for Chrome's permission first.
- `src/connect.ts` runs the **Connect** button: it opens the web app's
  `/connect` page with a random `state`, and when you press Connect there,
  reads the new token from a hidden element on that page. The state must
  match, so it only takes a token it asked for.
- Shared logic (URL parsing, matching, the note format) is in
  `packages/core` and has unit tests there.

## Limits

- Updating notes was tried on a signed-in Google Maps in December 2026, on
  a private list with three places: filling empty notes, changing them,
  keeping the person's own text, and a second run that changes nothing all
  worked. That test ran the page code (`bulk.ts` and `list-page.ts`) in the
  tab directly, not the whole extension. Not tried on a real list: the
  panel, opening places to link them, and lists long enough to scroll. If
  it can't find the notes, or skips places with a reason like "didn't see
  Google save it", press **Copy page details** in the panel. It copies what
  the extension sees on the page (no class names or scripts) to paste into
  a bug report.
- Adding places to a list was tried on a signed-in Google Maps in December
  2026, on a new list with three places: making the list, adding to it,
  "already there" on a second try, and reading the list back all worked.
  That test ran the page code (`list-page.ts`) in the tab directly, not the
  whole extension, so the run from start to end (batches, pauses, **Stop**,
  going back to the list) has only been tested on stand-in pages. If it
  skips places with a reason about the Save menu, open one of them, press
  Save so the menu is open, and press **Copy page details**.
- A place with a common name and no Places id may be skipped, because a
  search for its name opens a list of results or a different place.
- It reads Google's English button labels ("Add note", "Saving…", "Saved",
  "Save", "New list").
- Desktop Chrome only. Chrome on phones does not run extensions. On a
  phone, use **Copy note** on the place page in the web app and paste it
  into Google Maps.
- Only `www.google.com/maps` is covered, not country domains such as
  `google.co.uk`.

## Test

```bash
npm run test:e2e
```

This starts the web app on a free port with a throwaway database, loads the
extension into Playwright's Chromium, and checks linking, adding, filling
(for all types and for one type's list) and the settings popup on real
Google Maps pages. It then updates whole lists on stand-in list pages
served at Google Maps addresses: notes in text boxes and behind "Add note"
buttons, places that load as the list scrolls, linking on the way, a second
run that changes nothing, and **Update all lists**. Last, it adds missing
places to a list on stand-in place pages with a Save menu: from the list's
panel (places found by name and by Places id, one already ticked in the
menu, a search that opens a different place, one with no Google id, a
second run that opens nothing), and from the popup for a list that has to
be made first (including a menu that shows only Google's built-in lists). It can run while
`npm run dev` is running: the test server builds into `apps/web/.next-e2e`.
If no Chromium is found, run `npx playwright-core install chromium`.
