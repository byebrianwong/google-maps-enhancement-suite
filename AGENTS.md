# Notes for coding agents

Maps Enhancement Suite. The GitHub repo is `google-maps-enhancement-suite`;
the Chrome extension's display name is "Enhancement Suite for Google Maps".
In code, call the project "maps enhancement suite".

This is an npm workspaces monorepo. Run commands from the repo root.

- `apps/web`: Next.js 16 app (Maps Enhancement Suite). It has its own `AGENTS.md`
  about Next.js 16. Read it before changing anything in `apps/web`.
- `apps/extension`: Chrome extension (Manifest V3), bundled with esbuild.
  No framework.
- `packages/core`: plain TypeScript used by both apps, imported as
  `@repo/core`. Exported straight from source; there is no build step.

Rules:

- Sign-in: every page calls `requireUser()`, every exported server action
  calls `requireActionUser()` first, and every API route outside
  `/api/ext/*` calls `checkApiUser()` (all in `apps/web/src/lib/auth.ts`).
  `src/proxy.ts` only redirects page loads; it is not the check. The
  extension's API checks its token with `checkExtensionAuth()`.
- The database is Postgres: Supabase when `DATABASE_URL` is set, PGlite in
  `apps/web/data/pglite` otherwise. Tables live in the `maps_enhancement_suite` schema.
  After changing `apps/web/src/db/schema.ts`, run `npm run db:generate -w
  @repo/web`.
- Put logic that both apps need in `packages/core`, with tests next to it
  (`*.test.ts`, run by `npm test`).
- The web app serves the extension at `/api/ext/*`. The request and
  response types live in `packages/core/src/api.ts`. Change both sides in
  the same commit.
- The note text format (`packages/core/src/note.ts`) is stored inside
  people's Google Maps notes. Changing it means old notes stop being
  recognised and get a second block added. Keep `splitNote` able to read
  the old format if you change it. That includes the old app name: notes
  from before December 2026 end with "Park Picker".
- Google Maps page structure is not a stable interface. Do not add code
  that depends on Google's class names. For a single place, the extension
  only reads the page URL and the field the person is typing in. Updating
  a whole list has to read and click Google's list page; all of that is in
  `apps/extension/src/list-page.ts`, and it goes by roles, aria labels,
  headings and button text. Keep any new dependency on Google's page in
  that file.
- A real list has no Done button. Google saves a note by itself half a
  second after its text changes, so filling a note is saving it. Never try
  code on a person's real lists unless they said which list to use.
- Before finishing: `npm run typecheck`, `npm test`, `npm run lint`, and
  for extension changes `npm run test:e2e`.
