import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { toColumns } from "@/lib/fridge/amount";
import { changeSchema } from "@/lib/fridge/types";
import { badRequest } from "@/lib/logging/api";
import { ensureFood } from "@/lib/logging/save";
import { createClient, getUserId } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "That item isn't in your fridge any more." }, { status: 404 });
const signedOut = () => NextResponse.json({ error: "Sign in to continue." }, { status: 401 });

export async function PATCH(request: NextRequest, { params }: Context) {
  const userId = await getUserId();
  if (!userId) return signedOut();
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return notFound();
  const parsed = changeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Check the item has a name and an amount, then try again.");

  const { name, shape, location, amount, food } = parsed.data;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("inventory_items")
      .update({
        name,
        shape,
        location,
        ...toColumns(amount),
        // Left alone unless the person changed it; null removes the match.
        ...(food === undefined ? {} : { food_id: food ? await ensureFood(supabase, food) : null }),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id.data)
      .eq("user_id", userId)
      .select("id");
    if (error) throw error;
    return data.length ? NextResponse.json({ saved: true }) : notFound();
  } catch (error) {
    console.error("fridge_update_failed", { code: (error as { code?: string }).code });
    return NextResponse.json({ error: "That change wasn't saved. Try again." }, { status: 500 });
  }
}

export async function DELETE(_: NextRequest, { params }: Context) {
  const userId = await getUserId();
  if (!userId) return signedOut();
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return notFound();

  const supabase = await createClient();
  const { error } = await supabase.from("inventory_items").delete().eq("id", id.data).eq("user_id", userId);
  if (error) {
    console.error("fridge_delete_failed", { code: error.code });
    return NextResponse.json({ error: "That wasn't removed. Try again." }, { status: 500 });
  }
  return NextResponse.json({ removed: true });
}
