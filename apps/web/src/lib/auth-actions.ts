"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authMode, isAllowedEmail, safeNext } from "./supabase/config";
import { createSupabaseServerClient } from "./supabase/server";

// Sign-in is by email: Supabase sends a message with a link, and a 6-digit
// code if the project's email template includes one. The link works in the
// browser that asked for it. The code works anywhere, which matters for the
// home-screen app on a phone, where a link opens in the phone's browser
// instead of the app.

type Result = { ok: true } | { ok: false; error: string };

const emailSchema = z.string().trim().toLowerCase().email();

// The address of this app as the browser sees it, for the link in the email.
// SITE_URL overrides it, for when the app sits behind another domain.
async function siteOrigin(): Promise<string> {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  const h = await headers();
  const origin = h.get("origin");
  if (origin) return origin;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function sendSignInEmail(rawEmail: string, rawNext: string): Promise<Result> {
  if (authMode() !== "supabase") return { ok: false, error: "Sign-in is not set up on this server." };
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) return { ok: false, error: "That doesn't look like an email address." };
  const email = parsed.data;
  // Checked before Supabase sends anything, so the shared project doesn't
  // make accounts or send mail for people who can't use this app.
  if (!isAllowedEmail(email)) return { ok: false, error: "This email can't sign in to Maps Enhancement Suite." };

  const next = safeNext(rawNext);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${await siteOrigin()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function verifySignInCode(rawEmail: string, rawCode: string): Promise<Result> {
  if (authMode() !== "supabase") return { ok: false, error: "Sign-in is not set up on this server." };
  const email = emailSchema.safeParse(rawEmail);
  const code = rawCode.replace(/\s+/g, "");
  if (!email.success || !/^\d{6,10}$/.test(code)) return { ok: false, error: "Enter the code from the email." };
  if (!isAllowedEmail(email.data)) return { ok: false, error: "This email can't sign in to Maps Enhancement Suite." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.verifyOtp({ email: email.data, token: code, type: "email" });
  if (error) return { ok: false, error: "That code didn't work. It may have expired; ask for a new email." };
  return { ok: true };
}

export async function signOut() {
  if (authMode() === "supabase") {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
  redirect("/signin");
}
