import type { Metadata } from "next";
import { SettingsPanel } from "@/components/SettingsPanel";
import { requireUser } from "@/lib/auth";
import { listExtensionTokens } from "@/lib/extension";
import { getOrigins, getSettings, getTypes } from "@/lib/queries";
import { providerLabel } from "@/lib/routing";
import { authMode } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser("/settings");
  const [origins, settings, types, extensionTokens] = await Promise.all([
    getOrigins(),
    getSettings(),
    getTypes(),
    listExtensionTokens(),
  ]);
  return (
    <SettingsPanel
      origins={origins}
      settings={settings}
      types={types}
      providerLabel={providerLabel()}
      extensionTokens={extensionTokens}
      signedInAs={authMode() === "supabase" ? user.email : null}
    />
  );
}
