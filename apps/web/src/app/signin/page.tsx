import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/SignInForm";
import { currentUser } from "@/lib/auth";
import { authMode, safeNext } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  link: "That sign-in link didn't work. Links work once, in the browser that asked for them. Ask for a new email, or use the code in it.",
  "not-allowed": "That account can't use Maps Enhancement Suite.",
};

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  const params = await searchParams;
  const next = safeNext(typeof params.next === "string" ? params.next : null);
  const error = typeof params.error === "string" ? ERRORS[params.error] ?? null : null;

  const mode = authMode();
  if (mode === "missing") {
    return (
      <div className="p-4 max-w-md mx-auto w-full">
        <section className="card p-5 space-y-2 mt-8">
          <h1 className="text-xl font-bold">Sign-in is not set up</h1>
          <p className="text-sm text-ink-2">
            This server has no Supabase settings, so it lets nobody in. Set <code>NEXT_PUBLIC_SUPABASE_URL</code>,{" "}
            <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> and <code>ALLOWED_EMAILS</code>, then deploy again.
          </p>
        </section>
      </div>
    );
  }
  if (await currentUser()) redirect(next);

  return (
    <div className="p-4 max-w-md mx-auto w-full">
      <section className="card p-5 space-y-4 mt-8">
        <div>
          <h1 className="text-xl font-bold">Sign in to Maps Enhancement Suite</h1>
          <p className="text-sm text-ink-2 mt-1">We&apos;ll email you a sign-in link.</p>
        </div>
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        <SignInForm next={next} />
      </section>
    </div>
  );
}
