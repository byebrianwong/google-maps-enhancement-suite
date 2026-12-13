import type { Metadata } from "next";
import { ConnectExtension } from "@/components/ConnectExtension";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect the extension" };

// The Chrome extension opens this page when you press Connect in its popup,
// with a random `state` in the address. After you sign in and press Connect
// here, the page shows a new token in a hidden element, and the extension
// reads it from the page. See apps/extension/src/connect.ts.
export default async function ConnectPage({ searchParams }: PageProps<"/connect">) {
  const params = await searchParams;
  const state = typeof params.state === "string" ? params.state : null;
  await requireUser(state ? `/connect?state=${encodeURIComponent(state)}` : "/connect");

  return (
    <div className="p-4 max-w-md mx-auto w-full">
      <section className="card p-5 space-y-3 mt-8">
        <h1 className="text-xl font-bold">Connect the Chrome extension</h1>
        {state ? (
          <ConnectExtension state={state} />
        ) : (
          <p className="text-sm text-ink-2">
            Click the Enhancement Suite for Google Maps extension&apos;s icon in Chrome, enter this app&apos;s address,
            and press Connect. It opens this page ready to connect.
          </p>
        )}
      </section>
    </div>
  );
}
