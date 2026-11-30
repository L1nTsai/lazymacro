import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchBrandedFoods } from "./foods-db";

const nutrients = (kcal: number, protein: number, carbs: number, fat: number) => [
  { nutrientId: 1008, value: kcal },
  { nutrientId: 1003, value: protein },
  { nutrientId: 1005, value: carbs },
  { nutrientId: 1004, value: fat },
];

const product = (extra: Record<string, unknown> = {}) => ({
  fdcId: 1,
  description: "PROTEIN BAR",
  brandName: "Barebells",
  foodNutrients: nutrients(364, 36, 36, 13),
  ...extra,
});

function respond(foods: unknown[]) {
  return vi.fn(async () => new Response(JSON.stringify({ foods }), { status: 200 })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const sent = (fetcher: ReturnType<typeof respond>) =>
  fetcher.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { query: string });

beforeEach(() => vi.stubEnv("USDA_API_KEY", "test-key"));
afterEach(() => vi.unstubAllEnvs());

describe("searchBrandedFoods", () => {
  it("asks for a long list of branded results", async () => {
    const fetcher = respond([]);
    await searchBrandedFoods("barebells bar", fetcher);
    expect(sent(fetcher)).toEqual([{ query: "barebells bar", dataType: ["Branded"], pageSize: 50 }]);
  });

  it("also searches inside a named brand, so a big brand isn't ranked out of the results", async () => {
    const fetcher = respond([]);
    await searchBrandedFoods("Optimum Nutrition whey protein powder", fetcher, "Optimum Nutrition");
    expect(sent(fetcher).map((body) => body.query)).toEqual(['brandName:"Optimum Nutrition" whey protein powder', "Optimum Nutrition whey protein powder"]);
  });

  it("lists a product both searches found only once", async () => {
    const foods = await searchBrandedFoods("quest bar", respond([product({ brandName: "Quest" })]), "Quest");
    expect(foods).toHaveLength(1);
  });

  it("knows a product by its owner when the label has only a short brand name", async () => {
    const whey = product({ description: "GOLD STANDARD WHEY", brandName: "ON", brandOwner: "Optimum Nutrition, Inc." });
    const [food] = await searchBrandedFoods("whey", respond([whey]), "Optimum Nutrition");
    expect(food.brand).toBe("Optimum Nutrition");
  });

  it("keeps the label serving and the household size from the label", async () => {
    const [food] = await searchBrandedFoods("x", respond([product({ servingSize: 55, servingSizeUnit: "g", householdServingFullText: "1 BAR" })]));
    expect(food.portions).toEqual([{ label: "serving", grams: 55 }, { label: "bar", grams: 55 }]);
    expect(food.densityGPerMl).toBeNull();
  });

  it("divides a fractional household size", async () => {
    const [food] = await searchBrandedFoods("x", respond([product({ servingSize: 40, servingSizeUnit: "GRM", householdServingFullText: "2/3 cup" })]));
    expect(food.portions).toEqual([{ label: "serving", grams: 40 }, { label: "cup", grams: 60 }]);
  });

  it("treats a drink stated per 100 ml as 1 g per ml", async () => {
    const [food] = await searchBrandedFoods("x", respond([product({ servingSize: 414, servingSizeUnit: "MLT", householdServingFullText: "1 bottle" })]));
    expect(food.densityGPerMl).toBe(1);
    expect(food.portions).toEqual([{ label: "serving", grams: 414 }, { label: "bottle", grams: 414 }]);
  });

  it("reads USDA's OZA as a fluid ounce", async () => {
    const [food] = await searchBrandedFoods("x", respond([product({ servingSize: 340, servingSizeUnit: "ml", householdServingFullText: "11.5 OZA" })]));
    expect(food.portions).toEqual([{ label: "serving", grams: 340 }, { label: "fl oz", grams: 29.6 }]);
  });

  it("leaves out a household size that is just the weight again", async () => {
    const [food] = await searchBrandedFoods("x", respond([product({ servingSize: 28, servingSizeUnit: "g", householdServingFullText: "28 g" })]));
    expect(food.portions).toEqual([{ label: "serving", grams: 28 }]);
  });

  it("has no serving when the label size isn't in grams or ml", async () => {
    const [food] = await searchBrandedFoods("x", respond([product({ servingSize: 1, servingSizeUnit: "ONZ" })]));
    expect(food.portions).toEqual([]);
  });

  it("keeps only the newest label for a barcode listed twice", async () => {
    const foods = await searchBrandedFoods(
      "x",
      respond([
        product({ fdcId: 1, gtinUpc: "00850026520017", publishedDate: "2020-01-01", foodNutrients: nutrients(400, 30, 40, 15) }),
        product({ fdcId: 2, gtinUpc: "850026520017", publishedDate: "2025-06-01" }),
        product({ fdcId: 3, description: "OTHER BAR" }),
      ]),
    );
    expect(foods.map((f) => f.newFood?.sourceId)).toEqual(["2", "3"]);
    expect(foods[0].kcal).toBe(364);
  });

  it("puts the named brand first and keeps fifteen", async () => {
    const others = Array.from({ length: 20 }, (_, i) => product({ fdcId: i + 10, brandName: "Other" }));
    const foods = await searchBrandedFoods("quest bar", respond([...others, product({ fdcId: 99, brandName: "Quest" })]), "Quest");
    expect(foods).toHaveLength(15);
    expect(foods[0].brand).toBe("Quest");
  });

  it("returns nothing without a key", async () => {
    vi.stubEnv("USDA_API_KEY", "");
    const fetcher = respond([product()]);
    expect(await searchBrandedFoods("x", fetcher)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
