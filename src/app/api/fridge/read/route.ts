import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AiUnavailableError, readGroceryPhoto, readGroceryText } from "@/lib/ai/claude";
import { matchGroceries } from "@/lib/fridge/match";
import { aiErrorResponse, badRequest } from "@/lib/logging/api";
import { resolveDeps } from "@/lib/logging/deps";
import { limitReached } from "@/lib/logging/limit";
import { createClient, getUserId } from "@/lib/supabase/server";

/** Under Vercel's 4.5 MB request limit. The app shrinks photos well below this. */
const MAX_PHOTO_CHARS = 4_000_000;

const body = z.union([
  z.object({ text: z.string().trim().min(1).max(2000) }),
  z.object({ photo: z.string().min(1).max(MAX_PHOTO_CHARS).regex(/^[A-Za-z0-9+/]+={0,2}$/) }),
]);

/** Reads a grocery haul into a check list. Nothing is saved, including the photo. */
export async function POST(request: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Send up to 2,000 characters, or one photo.");

  try {
    const supabase = await createClient();
    const limited = await limitReached(supabase, "fridge");
    if (limited) return limited;
    const groceries = "photo" in parsed.data ? await readGroceryPhoto(parsed.data.photo) : await readGroceryText(parsed.data.text);
    return NextResponse.json({ items: await matchGroceries(groceries, resolveDeps(supabase, userId)) });
  } catch (error) {
    // The shared messages talk about meals, so unreadable input gets its own.
    if (error instanceof AiUnavailableError && (error.reason === "refused" || error.reason === "invalid")) {
      return NextResponse.json({ error: "That couldn't be read as groceries. Try again, or add foods by search.", retryable: false }, { status: 422 });
    }
    if (error instanceof AiUnavailableError) {
      const message = error.reason === "not_configured" ? "Reading groceries isn't set up yet. You can still add foods by search." : "Reading groceries isn't responding right now. Try again.";
      return NextResponse.json({ error: message, retryable: error.reason !== "not_configured" }, { status: 503 });
    }
    return aiErrorResponse(error);
  }
}
