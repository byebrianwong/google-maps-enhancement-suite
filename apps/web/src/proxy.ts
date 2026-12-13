import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authMode, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/config";

// Runs before every page request (see `config.matcher` below). It does two
// things when Supabase sign-in is set up:
//
// 1. Refreshes the sign-in session and writes the new cookies. Server
//    Components can't write cookies, so without this the session would
//    expire and you would be signed out.
// 2. Sends a signed-out page load to /signin. This is only a shortcut:
//    every page, server action and API route still checks for itself (see
//    src/lib/auth.ts), because this file can be skipped by a matcher change.
//
// It does not check the allowed-email list. Pages do that.

const PUBLIC_PATHS = ["/signin", "/auth/"];

export async function proxy(request: NextRequest) {
  if (authMode() !== "supabase") return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        // Stops a CDN from caching a response that sets someone's cookies.
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // getClaims() checks the token and refreshes it when it has expired.
  // Nothing may run between creating the client and this call.
  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims;

  const { pathname, search } = request.nextUrl;
  const isPage = request.method === "GET" && !pathname.startsWith("/api/");
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p));
  if (!signedIn && isPage && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/signin";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    const redirect = NextResponse.redirect(url);
    // Keep any cookie changes from the refresh above.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    for (const header of ["cache-control", "expires", "pragma"]) {
      const value = response.headers.get(header);
      if (value) redirect.headers.set(header, value);
    }
    return redirect;
  }
  return response;
}

export const config = {
  matcher: [
    // Everything except Next's own files, static files in public/, and the
    // extension's API (it signs in with a token, not cookies).
    "/((?!_next/static|_next/image|api/ext/|icons/|maplibre/|sw\\.js|manifest\\.webmanifest|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
