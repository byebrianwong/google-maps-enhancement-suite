// Settings for signing in with Supabase Auth. Used by the proxy and by
// server code. Both values are public: the publishable key is meant to be
// sent to browsers, and every check that matters happens on the server.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
export const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "";

// How the app decides who may use it:
// - "supabase": Supabase is set up. You must sign in with an allowed email.
// - "local": Supabase is not set up and this is `next dev`. Anyone who can
//   reach the dev server can use the app, as before sign-in existed. This
//   keeps `npm run dev` and the end-to-end test working with no accounts.
// - "missing": Supabase is not set up and this is a production server.
//   Every page and API refuses, so a deploy without sign-in is never open.
export type AuthMode = "supabase" | "local" | "missing";

export function authMode(): AuthMode {
  if (SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY) return "supabase";
  return process.env.NODE_ENV === "development" ? "local" : "missing";
}

// The emails allowed to sign in, from ALLOWED_EMAILS (comma-separated).
// The Supabase project is shared with other apps, so having an account there
// is not enough: the email must also be on this list. An empty list lets
// nobody in.
export function allowedEmails(): string[] {
  return (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowedEmail(email: string | null | undefined): boolean {
  return !!email && allowedEmails().includes(email.trim().toLowerCase());
}

// Where to go after signing in. Only paths inside this app are accepted, so
// a link can't send you to another site after you sign in.
//
// Checking for a leading "//" is not enough. Browsers drop tabs and newlines
// from an address and read a backslash as "/", so "/<tab>/evil.example" also leads
// to another site. This reads the path the way a browser does, then checks
// that it stays here.
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  const here = "http://app.invalid";
  try {
    const url = new URL(next, here);
    if (url.origin !== here || url.pathname.startsWith("//")) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
