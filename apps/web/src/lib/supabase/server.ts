import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config";

// A Supabase client for Server Components, Server Actions and Route
// Handlers. It reads and writes the sign-in cookies of the current request.
// Make a new one for each request; it is cheap.
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        // Server Components can't write cookies, and throw here. That is
        // fine: the proxy (src/proxy.ts) refreshes the session and writes
        // the cookies on every page request.
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {}
      },
    },
  });
}
