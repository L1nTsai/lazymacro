import { describe, expect, it, vi } from "vitest";
import type { Grocery } from "../ai/schemas";
import type { DraftFood } from "../logging/types";
import { matchGroceries, MAX_GROCERIES, type MatchDeps } from "./match";

const food = (name: string): DraftFood => ({
  id: null,
  name,
  brand: null,
  trust: "verified",
  sourceUrl: null,
  kcal: 100,
  protein: 5,
  carbs: 10,
  fat: 3,
  densityGPerMl: null,
  portions: [],
  newFood: null,
});

const grocery = (name: string, extra: Partial<Grocery> = {}): Grocery => ({
  name,
  food: name.toLowerCase(),
  brand: null,
  shape: "box",
  location: "fridge",
  count: null,
  grams: null,
  ...extra,
});

const deps = (extra: Partial<MatchDeps> = {}): MatchDeps => ({
  alias: async () => null,
  savedFoods: async () => [],
  usdaCandidates: async (query) => [food(`USDA ${query}`)],
  brandedFoods: async () => [],
  pickFoods: async (items) => items.map(() => 0),
  ...extra,
});

describe("matching a grocery haul", () => {
  it("takes the weight first, then a count, then assumes it's full", async () => {
    const items = await matchGroceries([grocery("Beef", { grams: 453.6, count: 1 }), grocery("Eggs", { count: 12 }), grocery("Milk")], deps());
    expect(items.map((item) => item.amount)).toEqual([
      { kind: "grams", value: 454 },
      { kind: "count", value: 12 },
      { kind: "level", value: "full" },
    ]);
  });

  it("keeps an item by name when nothing matches, without estimating", async () => {
    const [item] = await matchGroceries([grocery("Dragon dip")], deps({ pickFoods: async (items) => items.map(() => null) }));
    expect(item).toMatchObject({ name: "Dragon dip", food: null });
  });

  it("leaves items unmatched if the matcher fails", async () => {
    const [item] = await matchGroceries(
      [grocery("Milk")],
      deps({
        pickFoods: async () => {
          throw new Error("down");
        },
      }),
    );
    expect(item.food).toBeNull();
  });

  it("falls back to generic foods when no branded product is the one", async () => {
    const pickFoods = vi.fn<MatchDeps["pickFoods"]>(async (items) => items.map((item) => (item.candidates[0].startsWith("USDA") ? 0 : null)));
    const [item] = await matchGroceries([grocery("Yogurt", { brand: "Fage" })], deps({ brandedFoods: async () => [{ ...food("Another yogurt"), brand: "Fage" }], pickFoods }));
    expect(item.food?.name).toBe("USDA yogurt");
    expect(pickFoods).toHaveBeenCalledTimes(2);
  });

  it("never offers another brand's product for a named brand", async () => {
    const [item] = await matchGroceries([grocery("Yogurt", { brand: "Fage" })], deps({ brandedFoods: async () => [{ ...food("Other yogurt"), brand: "Oikos" }] }));
    expect(item.food?.name).toBe("USDA yogurt");
  });

  it("matches long lists in small batches, in order, up to the limit", async () => {
    const pickFoods = vi.fn<MatchDeps["pickFoods"]>(async (items) => items.map(() => 0));
    const items = await matchGroceries(
      Array.from({ length: MAX_GROCERIES + 5 }, (_, i) => grocery(`Item ${i}`)),
      deps({ pickFoods }),
    );
    expect(items).toHaveLength(MAX_GROCERIES);
    expect(items.map((item) => item.food?.name)).toEqual(items.map((_, i) => `USDA item ${i}`));
    expect(Math.max(...pickFoods.mock.calls.map(([batch]) => batch.length))).toBe(10);
  });
});
