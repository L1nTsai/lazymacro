import { brandMatches } from "./brand";
import type { DraftFood } from "./types";
import type { createClient } from "../supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
type Portion = DraftFood["portions"][number];

export const FOOD_COLUMNS =
  "id, name, brand, confidence, source, source_url, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, density_g_per_ml, food_portions(label, grams)";

type FoodRow = {
  id: string;
  name: string;
  brand: string | null;
  confidence: DraftFood["trust"];
  source: string;
  source_url: string | null;
  kcal_per_100g: number | string;
  protein_per_100g: number | string;
  carbs_per_100g: number | string;
  fat_per_100g: number | string;
  density_g_per_ml: number | string | null;
  food_portions: { label: string; grams: number | string }[] | null;
};

export function toDraftFood(row: FoodRow): DraftFood {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    trust: row.confidence,
    sourceUrl: row.source_url,
    kcal: Number(row.kcal_per_100g),
    protein: Number(row.protein_per_100g),
    carbs: Number(row.carbs_per_100g),
    fat: Number(row.fat_per_100g),
    densityGPerMl: row.density_g_per_ml === null ? null : Number(row.density_g_per_ml),
    portions: (row.food_portions ?? []).map((p) => ({ label: p.label, grams: Number(p.grams) })),
    newFood: null,
  };
}

export async function loadFood(supabase: Client, id: string): Promise<DraftFood | null> {
  const { data, error } = await supabase.from("foods").select(FOOD_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toDraftFood(data as unknown as FoodRow) : null;
}

/** Runs the ranked search, then loads full details, keeping the ranking. */
export async function searchFoods(supabase: Client, query: string, limit: number, sources?: string[]): Promise<DraftFood[]> {
  const { data: ranked, error } = await supabase.rpc("search_foods", { q: query, max_results: limit });
  if (error) throw error;
  const rows = (ranked ?? []) as { id: string; source: string }[];
  const ids = rows.filter((row) => !sources || sources.includes(row.source)).map((row) => row.id);
  if (ids.length === 0) return [];

  const { data, error: detailError } = await supabase.from("foods").select(FOOD_COLUMNS).in("id", ids);
  if (detailError) throw detailError;
  const byId = new Map((data as unknown as FoodRow[]).map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [toDraftFood(row)] : [];
  });
}

const BRANDED_TIMEOUT_MS = 3000;
// USDA ranks by any word, so the named brand can sit far down the list.
const BRANDED_FETCHED = 50;
const BRANDED_RESULTS = 15;
const NUTRIENT = { kcal: 1008, protein: 1003, carbs: 1005, fat: 1004 };
const GRAM_UNITS = new Set(["g", "grm", "gram", "grams"]);
const ML_UNITS = new Set(["ml", "mlt", "milliliter", "milliliters"]);
const LARGEST_SERVING = 2000;

type BrandedFood = {
  fdcId: number;
  description: string;
  brandName?: string;
  brandOwner?: string;
  gtinUpc?: string;
  publishedDate?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  foodNutrients?: { nutrientId: number; value?: number }[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "2/3 cup" or "1 BAR" from the label, as a label and the grams for one of it. */
function householdPortion(text: string | undefined, servingGrams: number): Portion | null {
  const match = /^\s*(\d+(?:\.\d+)?|\d+\/\d+)\s+([\p{L}][\p{L}\s.]*?)\s*$/u.exec(text ?? "");
  if (!match) return null;
  const [top, bottom] = match[1].split("/").map(Number);
  const amount = bottom ? top / bottom : top;
  const written = match[2].toLowerCase().replace(/\.$/, "").replace(/\s+/g, " ");
  // USDA's own unit codes: OZA is a fluid ounce, ONZ an ounce of weight.
  const label = written === "oza" || written === "fl. oz" ? "fl oz" : written;
  if (!(amount > 0) || label === "serving" || GRAM_UNITS.has(label) || ML_UNITS.has(label) || label === "oz" || label === "onz") return null;
  return { label, grams: round1(servingGrams / amount) };
}

/**
 * The label's serving, as the weight of one. USDA states branded values per
 * 100 ml for drinks, so a drink is treated as 1 g per ml: then a bottle or a
 * cup comes out exactly as the label says.
 */
function labelServing(food: BrandedFood): { portions: Portion[]; densityGPerMl: number | null } {
  const unit = food.servingSizeUnit?.trim().toLowerCase() ?? "";
  const densityGPerMl = ML_UNITS.has(unit) ? 1 : null;
  const size = food.servingSize;
  if (!(GRAM_UNITS.has(unit) || ML_UNITS.has(unit)) || !size || !(size > 0) || size > LARGEST_SERVING) return { portions: [], densityGPerMl };
  const grams = round1(size);
  const household = householdPortion(food.householdServingFullText, grams);
  return { portions: [{ label: "serving", grams }, ...(household ? [household] : [])], densityGPerMl };
}

/** USDA can list one barcode more than once; the newest label is the one to trust. */
function newestPerBarcode(foods: BrandedFood[]): BrandedFood[] {
  const kept: BrandedFood[] = [];
  const at = new Map<string, number>();
  for (const food of foods) {
    const code = food.gtinUpc?.replace(/^0+/, "");
    if (!code) {
      kept.push(food);
      continue;
    }
    const index = at.get(code);
    if (index === undefined) {
      at.set(code, kept.length);
      kept.push(food);
    } else if ((food.publishedDate ?? "") > (kept[index].publishedDate ?? "")) {
      kept[index] = food;
    }
  }
  return kept;
}

/** One request to USDA's branded search. A failed request finds nothing. */
async function requestBranded(query: string, key: string, fetcher: typeof fetch): Promise<BrandedFood[]> {
  const url = new URL("https://api.nal.usda.gov/fdc/v1/foods/search");
  url.searchParams.set("api_key", key);
  try {
    // Sent as a POST because USDA's server rejects about half of the GET
    // searches that name a field, such as brandName.
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, dataType: ["Branded"], pageSize: BRANDED_FETCHED }),
      signal: AbortSignal.timeout(BRANDED_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error("usda_branded_failed", { status: response.status });
      return [];
    }
    const body = (await response.json()) as { foods?: BrandedFood[] };
    return body.foods ?? [];
  } catch (error) {
    console.error("usda_branded_failed", { message: error instanceof Error ? error.message : "unknown" });
    return [];
  }
}

/**
 * The same search, weighted toward one brand's own products. A plain search
 * ranks by every word, so a big brand can be missing from the results entirely.
 */
function withinBrand(query: string, brand: string): string {
  const name = brand.replace(/["\\]/g, " ").trim();
  const rest = query.toLowerCase().startsWith(brand.toLowerCase()) ? query.slice(brand.length).trim() : query;
  return `brandName:"${name}" ${rest}`.trim();
}

/**
 * The name a product is filed under. Some labels carry a short name ("ON") while
 * the company that owns them is the brand people say.
 */
function brandOf(food: BrandedFood, wanted: string | null): string | null {
  const own = food.brandName ?? food.brandOwner ?? null;
  if (!wanted || brandMatches({ name: food.description, brand: own }, wanted)) return own;
  return brandMatches({ name: "", brand: food.brandOwner ?? null }, wanted) ? wanted : own;
}

/** USDA's branded foods, over its API. Optional: it needs a free data.gov key. */
export async function searchBrandedFoods(query: string, fetcher: typeof fetch = fetch, brand: string | null = null): Promise<DraftFood[]> {
  const key = process.env.USDA_API_KEY;
  if (!key) return [];
  const queries = brand ? [withinBrand(query, brand), query] : [query];
  const results = await Promise.all(queries.map((q) => requestBranded(q, key, fetcher)));
  // Taken in turns, so neither search crowds the other out of a short list.
  const turns = Array.from({ length: Math.max(...results.map((list) => list.length)) }, (_, i) => results.flatMap((list) => list.slice(i, i + 1))).flat();
  // Both searches can return the same product.
  const unique = [...new Map(turns.map((food) => [food.fdcId, food])).values()];

  try {
    const found = newestPerBarcode(unique).flatMap((food) => {
      const value = (id: number) => food.foodNutrients?.find((n) => n.nutrientId === id)?.value;
      const kcal = value(NUTRIENT.kcal);
      const protein = value(NUTRIENT.protein);
      const carbs = value(NUTRIENT.carbs);
      const fat = value(NUTRIENT.fat);
      if (kcal === undefined || protein === undefined || carbs === undefined || fat === undefined) return [];
      if (kcal > 1000 || protein > 100 || carbs > 100 || fat > 100) return [];
      return [
        {
          id: null,
          name: food.description,
          brand: brandOf(food, brand),
          trust: "verified" as const,
          sourceUrl: `https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`,
          kcal,
          protein,
          carbs,
          fat,
          ...labelServing(food),
          newFood: { source: "usda" as const, sourceId: String(food.fdcId) },
        },
      ];
    });
    // The named brand's products go first; the sort keeps USDA's order otherwise.
    if (brand) found.sort((a, b) => Number(brandMatches(b, brand)) - Number(brandMatches(a, brand)));
    return found.slice(0, BRANDED_RESULTS);
  } catch (error) {
    console.error("usda_branded_failed", { message: error instanceof Error ? error.message : "unknown" });
    return [];
  }
}
