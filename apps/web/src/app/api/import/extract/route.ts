import { checkApiUser } from "@/lib/auth";
import { extractErrorMessage, extractPlaces, MAX_IMPORT_CHARS } from "@/lib/importing/extract";

// Reads pasted text and returns the places in it. See lib/importing/extract.ts.
export async function POST(req: Request) {
  const denied = await checkApiUser();
  if (denied) return denied;
  let text = "";
  try {
    const body = (await req.json()) as { text?: unknown };
    text = typeof body.text === "string" ? body.text.trim() : "";
  } catch {
    return Response.json({ error: "Send JSON with a text field." }, { status: 400 });
  }
  if (!text) return Response.json({ error: "Paste some text first." }, { status: 400 });
  if (text.length > MAX_IMPORT_CHARS) {
    return Response.json(
      { error: `That is ${text.length.toLocaleString()} characters. The limit is ${MAX_IMPORT_CHARS.toLocaleString()}. Paste a smaller part.` },
      { status: 413 },
    );
  }
  try {
    return Response.json(await extractPlaces(text));
  } catch (err) {
    return Response.json({ error: extractErrorMessage(err) }, { status: 502 });
  }
}
