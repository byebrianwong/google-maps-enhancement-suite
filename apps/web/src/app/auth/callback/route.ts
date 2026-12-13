import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { isAllowedEmail, safeNext } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// The link in the sign-in email lands here. Supabase sends one of two kinds
// of link, depending on the project's email template:
// - ?code=...: swapped for a session. Only works in the browser that asked
//   for the email, because that browser holds the other half of the code.
// - ?token_hash=...&type=...: checked directly, in any browser.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const next = safeNext(params.get("next"));
  const supabase = await createSupabaseServerClient();

  let failed = true;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  if (code) {
    failed = !!(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type) {
    failed = !!(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }

  const back = (error: string) =>
    NextResponse.redirect(new URL(`/signin?error=${error}&next=${encodeURIComponent(next)}`, request.url));
  if (failed) return back("link");

  // The shared Supabase project has accounts for other apps too.
  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === "string" ? data.claims.email : null;
  if (!isAllowedEmail(email)) {
    await supabase.auth.signOut();
    return back("not-allowed");
  }
  return NextResponse.redirect(new URL(next, request.url));
}
