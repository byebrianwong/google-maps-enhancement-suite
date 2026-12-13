import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { cleanExtracted, parsePlaceLines, type ExtractedPlace } from "@repo/core";

// Turns pasted text into a list of places. With ANTHROPIC_API_KEY set, Claude
// reads the text, which copes with captions, comments and mixed-up lists.
// Without a key, each line is read as one place (parsePlaceLines).

// Claude Haiku is enough for pulling names out of text, and is fast and cheap.
const MODEL = "claude-haiku-5-5";

// About 25,000 words. Longer pastes are almost always a whole page by
// mistake; the import page says so instead of sending it.
export const MAX_IMPORT_CHARS = 150_000;

export type ExtractMethod = "claude" | "lines";

export function claudeConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

const PlacesSchema = z.object({
  places: z.array(
    z.object({
      name: z.string().describe("The place's name as written, without emoji or list numbers"),
      area: z
        .string()
        .nullable()
        .describe("City, neighbourhood or country if the text gives one for this place, else null"),
      note: z
        .string()
        .nullable()
        .describe("A short note on what the text says about this place, in the text's own words, else null"),
      link: z.string().nullable().describe("A URL the text gives for this place, else null"),
    }),
  ),
});

const SYSTEM = `You pull a list of real-world places out of text that a person pasted, often copied from an Instagram post, its caption or its comments, or from a note.

Return every distinct place that the text recommends or mentions as somewhere to go: restaurants, cafes, bars, shops, parks, viewpoints, museums, hotels, beaches and so on.

- Use the name as written. Remove emoji, list numbers and hashtags from it.
- If the text says a city, area or country for a place, or for the whole list, put it in "area" for each place it applies to.
- Leave out the account names, the post's own title, and generic words that are not a place ("brunch", "the beach") unless a specific place is meant.
- If the same place appears twice, return it once.
- If there are no places, return an empty list.`;

export async function extractPlaces(text: string): Promise<{ places: ExtractedPlace[]; method: ExtractMethod }> {
  if (!claudeConfigured()) return { places: parsePlaceLines(text), method: "lines" };

  const client = new Anthropic();
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    // Extraction needs little reasoning; low effort keeps it quick.
    output_config: { effort: "low", format: zodOutputFormat(PlacesSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content: `<pasted_text>\n${text}\n</pasted_text>` }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("Claude declined to read this text. Try a shorter piece, or paste one place per line.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("The list was too long to read in one go. Try importing it in two halves.");
  }
  const parsed = response.parsed_output;
  if (!parsed) throw new Error("Claude's answer could not be read. Try again.");
  return { places: cleanExtracted(parsed.places), method: "claude" };
}

// A message for the import page from an error thrown above or by the SDK.
export function extractErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was refused. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "The Anthropic API is rate limiting requests. Wait a minute and try again.";
  if (err instanceof Anthropic.APIError) return `The Anthropic API returned an error (${err.status ?? "no status"}): ${err.message}`;
  return (err as Error)?.message ?? String(err);
}
