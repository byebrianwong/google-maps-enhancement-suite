import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { ExtPlace, ExtType } from "@repo/core";
import { db } from "@/db";
import { extensionTokens, type ExtensionToken } from "@/db/schema";
import { authMode, isAllowedEmail } from "./supabase/config";
import type { PlaceSummary, TypeWithCriteria } from "./queries";

// The Chrome extension calls /api/ext/* with a token in an
// "Authorization: Bearer <token>" header. It can't use the sign-in cookies:
// its requests come from the extension, not from this site.
//
// Each token belongs to one connected browser and to the email that made
// it. A token is made when you press Connect in the extension (see
// /connect), or by hand in Settings. Only its SHA-256 hash is stored, so a
// copy of the database can't be used to call the API. A token stops working
// when it is revoked in Settings, or when its email is taken off
// ALLOWED_EMAILS.

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

// Makes a token and returns it. This is the only time it can be read.
export async function createExtensionToken(email: string, label: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(extensionTokens).values({ id: crypto.randomUUID(), email, label, tokenHash: hash(token) });
  return token;
}

export type ExtensionTokenInfo = Omit<ExtensionToken, "tokenHash">;

export async function listExtensionTokens(): Promise<ExtensionTokenInfo[]> {
  return db
    .select({
      id: extensionTokens.id,
      email: extensionTokens.email,
      label: extensionTokens.label,
      createdAt: extensionTokens.createdAt,
      lastUsedAt: extensionTokens.lastUsedAt,
    })
    .from(extensionTokens)
    .orderBy(desc(extensionTokens.createdAt));
}

export async function revokeExtensionToken(id: string): Promise<void> {
  await db.delete(extensionTokens).where(eq(extensionTokens.id, id));
}

// Last-used times are saved at most this often, so each request doesn't write.
const LAST_USED_EVERY_MS = 60 * 60 * 1000;

// Returns an error Response if the request is not allowed, or null if it is.
export async function checkExtensionAuth(req: Request): Promise<Response | null> {
  const mode = authMode();
  if (mode === "missing") {
    return Response.json({ error: "Sign-in is not set up on this server, so the extension can't connect." }, { status: 503 });
  }
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const [row] = given
    ? await db.select().from(extensionTokens).where(eq(extensionTokens.tokenHash, hash(given)))
    : [];
  // In local mode tokens are made by the "local" user. Outside it, the
  // email must still be allowed.
  const allowed = row && (mode === "local" ? true : isAllowedEmail(row.email));
  if (!allowed) {
    return Response.json(
      { error: "Wrong, revoked or missing token. Click the extension's icon and press Connect again." },
      { status: 401 },
    );
  }
  const now = Date.now();
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
    await db.update(extensionTokens).set({ lastUsedAt: new Date(now) }).where(eq(extensionTokens.id, row.id));
  }
  return null;
}

export function toExtType(t: TypeWithCriteria): ExtType {
  return {
    id: t.id,
    name: t.name,
    emoji: t.emoji,
    listName: t.googleListName || t.name,
    noteShowsRatings: t.noteShowsRatings,
    criteria: t.criteria.map((c) => ({ id: c.id, label: c.label })),
  };
}

export function toExtPlace(p: PlaceSummary): ExtPlace {
  const scores: Record<string, number | null> = {};
  for (const typeId of p.typeIds) scores[typeId] = p.scores[typeId]?.score ?? null;
  return {
    id: p.id,
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    typeIds: p.typeIds,
    scores,
    ratings: p.ratingMap,
    lastVisitAt: p.lastVisitAt,
    googleFid: p.googleFid,
    googleName: p.googleName,
    googlePlaceId: p.googlePlaceId,
  };
}
