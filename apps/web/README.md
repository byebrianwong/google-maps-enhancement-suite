# Maps Enhancement Suite

Rate places by what matters for a given kind of trip, and answer one question
fast: **"I have about an hour. Which park should I go to right now?"**

Built for two trips to start with, dog park and baby park, each with its own
checklist. You can add more types and criteria in Settings.

## What it does

- **Go** (home screen): pick a trip type, a starting point, a travel mode and a
  time budget. Every place shows one-way travel time, how long you would get
  there after going and coming back, its score, and when you last went.
  Places that do not fit are dimmed. "Go" logs a visit and opens directions in
  Google Maps.
- **Places**: everything you have saved, on a map and in a list, filterable by
  type.
- **Place detail**: rate each criterion 1 to 5, log visits with a note, see
  travel time from each starting point, move the pin, add notes.
- **Add**: search by name or address, "find parks near map center" using
  OpenStreetMap, or tap the map to drop a pin.
- **Import** (Add, then "Import a list"): paste a list of places, such as an
  Instagram caption or a note, or choose a text file. The app finds each
  place, shows the best match on a map with a few alternatives, and flags
  places you have already saved. Fix or drop any row, then save them all to
  an existing type or a new list (for example "Tokyo food"). A place you had
  already saved gets the type added instead of a second copy. What the text
  said about a place, and any link, goes in its notes.
- **Settings**: starting points (Home, Work, ...), defaults, place types,
  travel-time provider, the browsers connected to the Chrome extension, and
  sign-out.
- **Place type editor** (Settings, then a type): what you rate for that type,
  what a 1 and a 5 mean for each criterion, and how much each one counts in
  the overall score. A criterion can count 0 to 3 times; at 0 it is still
  rated and shown but left out of the score. The page previews the change on
  your own places, and the Google Maps note, before you save. Each type can
  name its Google Maps list (for example "Dog parks").
- **Google Maps note**: each place page shows the note the Chrome extension
  writes into your Google Maps lists, with a Copy button for doing it by
  hand on a phone. Pick "All types" for one line per type, or one type's
  list for that type's score with each rating below it.

It is a web app that installs to a phone home screen as a PWA. Same code on
desktop and mobile.

## Run it

From the repo root:

```bash
npm install
npm run dev
```

Open http://localhost:3000. `npm run dev` creates a local database in
`apps/web/data/pglite`, runs migrations and seeds the two starter types.

The local database is [PGlite](https://pglite.dev): real Postgres, running
inside the app, with no server to install. Only one program can open it at a
time, so stop `npm run dev` before running `npm run db:studio` on it.

With no Supabase settings, `npm run dev` runs in **local mode**: there is no
sign-in, and anyone who can reach the dev server can use the app. Settings
says so under Account. See [Sign-in](#sign-in) to turn it on.

On your phone, open the same URL on your local network (the dev server prints
it) and use "Add to Home Screen".

### Moving from the old SQLite database

The app used to keep its data in SQLite, in `apps/web/data/app.db`. To copy
your places into the database the app uses now (local PGlite, or Supabase if
`DATABASE_URL` is set):

```bash
npm run db:setup -w @repo/web
npm run db:copy-from-sqlite -w @repo/web -- --from ./data/app.db
npm run db:copy-from-sqlite -w @repo/web -- --from ./data/app.db --yes
```

The first copy command only counts rows. With `--yes` it copies everything in
one transaction, replacing the starter types. It refuses if the target
already has places. Travel times aren't copied (they come back on their own),
and the extension must be connected again. `app.db` is left as it is.

## Optional: better travel times

By default driving times come from the free OSRM demo router, and walking and
biking use a distance estimate. For traffic-aware times on all modes, put a
Google Maps Platform key with the **Routes API** enabled in `.env.local`:

```
GOOGLE_MAPS_API_KEY=...
```

See `.env.example`. Travel times are cached for 7 days per starting point,
place and mode. Settings has a button to clear the cache.

## Optional: better imports

The Import page works with no keys: it reads one place per line and looks
places up in OpenStreetMap. Two keys make it better. Put them in
`.env.local`:

```
ANTHROPIC_API_KEY=...
GOOGLE_MAPS_API_KEY=...
```

- `ANTHROPIC_API_KEY`: Claude (Haiku) reads the pasted text, so messy
  captions, comments and mixed lists work. Get a key at
  https://platform.claude.com. The text is sent to Anthropic's API. Without
  the key, each line counts as one place, with list numbers, emoji, hashtags
  and links taken out. "Name - City" and "Name (City)" are read as a name and
  an area.
- `GOOGLE_MAPS_API_KEY` (the same key as for travel times, with **Places API
  (New)** enabled too): matches come from Google Maps, and Google's place id
  is saved with each place. The Chrome extension needs that id to open the
  place in Google Maps. Each lookup asks only for the id, name, address and
  location, which Google bills as "Text Search Pro". Asking for more fields
  would move it to a dearer tier.

## External services (all free, no keys)

| Service | Used for |
| --- | --- |
| [OpenFreeMap](https://openfreemap.org) | Map tiles |
| [Photon](https://photon.komoot.io) | Place and address search, and import lookups when no Google key is set |
| [Overpass API](https://overpass-api.de) | "Find parks near map center" |
| [OSRM demo](https://project-osrm.org) | Driving times when no Google key is set |

These are shared public servers with fair-use limits. Fine for personal use.

## Sign-in

Sign-in uses [Supabase Auth](https://supabase.com/docs/guides/auth) by email,
from the same Supabase project as the database. Only the emails in
`ALLOWED_EMAILS` get in. The Supabase project is shared with other apps, so
an account there is not enough. Everyone on the list sees the same places.

The sign-in email has a link, and a 6-digit code if the project's "Magic
Link" email template includes `{{ .Token }}`. The link works only in the
browser that asked for it. On a phone, the home-screen app is a separate
browser, so use the code there.

How the app decides who gets in (`src/lib/supabase/config.ts`):

| Supabase settings | Server | Result |
| --- | --- | --- |
| set | any | Sign in with an allowed email |
| not set | `next dev` | Local mode: no sign-in |
| not set | production | Everyone refused, so a deploy without sign-in is never open |

Every page, server action and API route checks sign-in itself
(`src/lib/auth.ts`). `src/proxy.ts` keeps the session fresh and sends
signed-out page loads to `/signin`.

### Trying real sign-in on your Mac

`supabase/config.toml` sets up a local Supabase with only Auth, a test email
inbox and Postgres, on ports 55320 to 55329 so it can run next to another
project's local Supabase. It needs Docker.

```bash
cd apps/web
supabase start -x realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
```

Put the printed values in `apps/web/.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY>
ALLOWED_EMAILS=you@example.com
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55322/postgres
```

Then `npm run dev`. Sign-in emails land in the test inbox at
http://127.0.0.1:55324, not a real mailbox. `supabase stop` shuts it down.

## The Chrome extension's API

The extension calls `/api/ext/*` with a token, not the sign-in cookies. To
connect it, click its icon, enter the App URL, and press **Connect**. That
opens `/connect` in the app, where you sign in and press Connect. The page
hands a new token to the extension.

Each connected browser has its own token, listed in Settings under Chrome
extension, where it can be disconnected. Only a hash of each token is stored.
A token also stops working when its email is taken off `ALLOWED_EMAILS`.
Settings can also make a token to paste by hand.

## Deploying

On Vercel, set the project's Root Directory to `apps/web`; Vercel installs the
whole workspace from the repo root. Set the environment variables in
`.env.example`: `DATABASE_URL` (and ideally `DATABASE_MIGRATION_URL`),
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and
`ALLOWED_EMAILS`.

`npm run build` runs migrations against the database first
(`scripts/setup-db.ts`). The first build makes the `maps_enhancement_suite` schema and
its tables, then adds the starter types if there are none. Every table has
row-level security turned on with no policies. The app connects as the table
owner, which RLS doesn't limit. Supabase's public API roles get nothing, even
if the schema is ever exposed to the Data API.

In the Supabase dashboard, under Authentication > URL Configuration, add
`https://<your-app>/auth/callback` to the Redirect URLs. Otherwise the link
in the sign-in email goes to the project's Site URL, which belongs to
another app.

## Layout

```
src/db/             schema (Drizzle), client, seed
src/proxy.ts        keeps the sign-in session fresh, sends signed-out pages to /signin
src/lib/            time helpers, routing providers, search clients
src/lib/auth.ts     who is signed in; checks for pages, actions and API routes
src/lib/supabase/   Supabase client and sign-in settings
src/lib/importing/  reading pasted text (Claude or one place per line) and looking places up
src/lib/actions.ts  server actions (all writes)
src/lib/auth-actions.ts  send the sign-in email, check the code, sign out
src/lib/queries.ts  reads
src/lib/extension.ts  tokens for the Chrome extension's API
src/app/            pages and API routes
src/app/signin/     sign-in page; src/app/auth/callback/ is where the email link lands
src/app/connect/    where the extension's Connect button lands
src/app/api/ext/    the API the Chrome extension calls
src/app/api/import/ the Import page's text reading and place lookup
src/components/     screens and the shared MapView
drizzle/            migrations (Postgres, schema maps_enhancement_suite)
supabase/           local Supabase for trying sign-in (not used for migrations)
scripts/            db setup, copy from the old SQLite database, maplibre worker copy
```

Scoring, moon ratings and the Google Maps note format live in
`packages/core`, shared with the extension. So do the import helpers that
need no network: reading one place per line, picking the best match, and
finding places already saved (`packages/core/src/importing.ts`).

## Scripts

Run these inside `apps/web`, or from the root with `-w @repo/web`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Set up DB, start dev server |
| `npm run build` / `npm start` | Production build and serve |
| `npm run db:setup` | Run migrations and add the starter types |
| `npm run db:generate` | Generate a migration after editing `src/db/schema.ts` |
| `npm run db:studio` | Browse the database |
| `npm run db:copy-from-sqlite` | Copy places from the old SQLite `app.db` (see above) |
| `npm run typecheck` / `npm run lint` | Checks |
