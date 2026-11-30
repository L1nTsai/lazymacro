import { NextResponse, type NextRequest } from "next/server";
import { addItems } from "@/lib/fridge/items";
import { addSchema } from "@/lib/fridge/types";
import { badRequest } from "@/lib/logging/api";
import { createClient, getUserId } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });

  const parsed = addSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Check each item has a name and an amount, then try again.");

  try {
    await addItems(await createClient(), userId, parsed.data.items);
    return NextResponse.json({ added: parsed.data.items.length });
  } catch (error) {
    console.error("fridge_add_failed", { code: (error as { code?: string }).code });
    return NextResponse.json({ error: "Your groceries weren't saved. Try again." }, { status: 500 });
  }
}
