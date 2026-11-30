import { ensureFood } from "../logging/save";
import type { createClient } from "../supabase/server";
import { fromColumns, toColumns } from "./amount";
import type { FridgeDraft, FridgeItem } from "./types";

type Client = Awaited<ReturnType<typeof createClient>>;

const COLUMNS = "id, name, shape, location, quantity_g, pieces, level, foods(name)";

export async function loadFridge(supabase: Client, userId: string): Promise<FridgeItem[]> {
  const { data, error } = await supabase
    .from("inventory_items")
    .select(COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(500);
  if (error) throw error;
  return data.map((row) => ({
    id: row.id,
    name: row.name,
    shape: row.shape,
    location: row.location,
    amount: fromColumns(row),
    foodName: (row.foods as unknown as { name: string } | null)?.name ?? null,
  }));
}

/** The id comes from the check list, so sending the same list twice adds nothing. */
export async function addItems(supabase: Client, userId: string, drafts: FridgeDraft[]): Promise<void> {
  const rows = await Promise.all(
    drafts.map(async ({ id, name, shape, location, amount, food }) => ({
      id,
      user_id: userId,
      food_id: food ? await ensureFood(supabase, food) : null,
      name,
      shape,
      location,
      ...toColumns(amount),
    })),
  );
  const { error } = await supabase.from("inventory_items").upsert(rows, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}
