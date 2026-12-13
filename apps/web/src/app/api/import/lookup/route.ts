import { NextRequest } from "next/server";
import { checkApiUser } from "@/lib/auth";
import { lookupPlace } from "@/lib/importing/lookup";

// Looks up one place by name. See lib/importing/lookup.ts.
export async function GET(req: NextRequest) {
  const denied = await checkApiUser();
  if (denied) return denied;
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ candidates: [] });
  if (q.length > 300) return Response.json({ candidates: [], error: "Search text is too long." }, { status: 400 });
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  const lng = Number(req.nextUrl.searchParams.get("lng"));
  const near = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : undefined;
  try {
    return Response.json(await lookupPlace(q, near));
  } catch (err) {
    return Response.json({ candidates: [], error: (err as Error).message }, { status: 502 });
  }
}
