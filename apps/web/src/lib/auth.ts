import "server-only";
import { redirect } from "next/navigation";
import { authMode, isAllowedEmail } from "./supabase/config";
import { createSupabaseServerClient } from "./supabase/server";

// Who is using the app. In local mode (see authMode) there is no sign-in
// and the user is "local".
export type User = { email: string };

const LOCAL_USER: User = { email: "local" };

// The signed-in user, if they are allowed in. getClaims() checks the
// session token's signature, so a forged cookie is not trusted.
export async function currentUser(): Promise<User | null> {
  const mode = authMode();
  if (mode === "local") return LOCAL_USER;
  if (mode === "missing") return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === "string" ? data.claims.email : null;
  return isAllowedEmail(email) ? { email: email!.toLowerCase() } : null;
}

// For pages: the user, or a redirect to the sign-in page. `next` is where
// to come back to afterwards.
export async function requireUser(next?: string): Promise<User> {
  const user = await currentUser();
  if (user) return user;
  redirect(next ? `/signin?next=${encodeURIComponent(next)}` : "/signin");
}

// For server actions. Each action checks for itself: the proxy only
// redirects page loads, and an action can be called from anywhere.
export async function requireActionUser(): Promise<User> {
  const user = await currentUser();
  if (!user) throw new Error("You are signed out. Reload the page and sign in again.");
  return user;
}

// For the app's own API routes (search, discover, travel): null if the
// request may go ahead, or a 401 response to send back.
export async function checkApiUser(): Promise<Response | null> {
  if (await currentUser()) return null;
  return Response.json({ error: "Sign in first." }, { status: 401 });
}
