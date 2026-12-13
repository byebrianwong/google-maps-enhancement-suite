import type { Metadata } from "next";
import { PlacesList } from "@/components/PlacesList";
import { getPlaces, getTypes } from "@/lib/queries";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Places" };

export default async function PlacesPage() {
  await requireUser("/places");
  const types = await getTypes();
  const places = await getPlaces(types);
  return <PlacesList places={places} types={types} />;
}
