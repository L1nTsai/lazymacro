import { describe, expect, it, vi } from "vitest";
import type { ParsedItem, RestaurantResult } from "../ai/schemas";
import { candidateLabel, resolveMeals, sizedMatch, withBroaderSearch, withStatedWeight, type ResolveDeps } from "./resolve";
import type { DraftFood } from "./types";

const usda = (name: string, kcal = 100, extra: Partial<DraftFood> = {}): DraftFood => ({
  id: "00000000-0000-4000-8000-000000000001",
  name,
  brand: null,
  trust: "verified",
  sourceUrl: null,
  kcal,
  protein: 10,
  carbs: 10,
  fat: 1,
  densityGPerMl: null,
  portions: [],
  newFood: null,
  ...extra,
});

const parsed = (food: string, extra: Partial<ParsedItem> = {}): ParsedItem => ({
  phrase: food,
  food,
  brand: null,
  quantity: 100,
  unit: "g",
  restaurant: null,
  modifications: [],
  assumptions: [],
  ...extra,
});

/** By default nothing is found anywhere, and the AI must not be needed. */
function deps(overrides: Partial<ResolveDeps> = {}): ResolveDeps {
  return {
    alias: vi.fn(async () => null),
    lastChoice: vi.fn(async () => null),
    savedFoods: vi.fn(async () => []),
    usdaCandidates: vi.fn(async () => []),
    brandedFoods: vi.fn(async () => []),
    pickFoods: vi.fn(async (items) => items.map(() => 0)),
    lookupRestaurant: vi.fn(async () => null),
    buildDish: vi.fn(async () => []),
    estimateFood: vi.fn(async () => {
      throw new Error("the AI estimate should not have been used");
    }),
    estimateSizes: vi.fn(async (items) => items.map(() => null)),
    ...overrides,
  };
}

const context = { today: "2026-11-05", hour: 8, source: "text" as const, transcript: "x" };
const run = (items: ParsedItem[], d: ResolveDeps, when: "today" | "yesterday" = "today", meal: "lunch" | null = null) =>
  resolveMeals({ meals: [{ when, meal, items }] }, context, d);

const estimate = { kcal_per_100g: 200, protein_per_100g: 10, carbs_per_100g: 20, fat_per_100g: 8 };

describe("the order of food sources", () => {
  it("uses a person's alias first and asks the AI nothing", async () => {
    const d = deps({ alias: vi.fn(async () => ({ food: usda("My whey"), defaultGrams: 32 })) });
    const { meals } = await run([parsed("whey", { quantity: 1, unit: "scoop", assumptions: ["Brand not stated"] })], d);
    expect(meals[0].items[0].food.name).toBe("My whey");
    expect(meals[0].items[0].grams).toBe(32);
    expect(meals[0].items[0].assumptions).toEqual([]);
    expect(d.pickFoods).not.toHaveBeenCalled();
    expect(d.usdaCandidates).not.toHaveBeenCalled();
  });

  it("uses their last choice next, and flags it when a detail was missing", async () => {
    const d = deps({ lastChoice: vi.fn(async () => usda("Milk, whole")) });
    const { meals } = await run([parsed("milk", { assumptions: ["Fat % not stated"] })], d);
    expect(meals[0].items[0].food.name).toBe("Milk, whole");
    expect(meals[0].items[0].assumptions).toEqual(["Used your last choice"]);
  });

  it("uses a team-saved food on an exact name", async () => {
    const d = deps({ savedFoods: vi.fn(async () => [usda("Grandma's chili")]) });
    const { meals } = await run([parsed("grandma's chili")], d);
    expect(meals[0].items[0].food.name).toBe("Grandma's chili");
    expect(d.pickFoods).not.toHaveBeenCalled();
  });

  it("chooses among database entries in one AI call, and takes macros from the database", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async (q) => [usda(`${q} A`, 50), usda(`${q} B`, 379)]),
      pickFoods: vi.fn(async (items) => items.map(() => 1)),
    });
    const { meals } = await run([parsed("oats", { quantity: 60 }), parsed("milk", { quantity: 300 })], d);
    expect(d.pickFoods).toHaveBeenCalledTimes(1);
    expect(meals[0].items[0].food.name).toBe("oats B");
    expect(meals[0].items[0].food.kcal).toBe(379);
    expect(d.estimateFood).not.toHaveBeenCalled();
  });

  it("never uses an AI estimate while the database has the food", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Apples, raw")]) });
    await run([parsed("apple")], d);
    expect(d.estimateFood).not.toHaveBeenCalled();
    expect(d.buildDish).not.toHaveBeenCalled();
  });

  it("falls to USDA branded foods when the AI rejects every generic match", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async () => [usda("Not it")]),
      brandedFoods: vi.fn(async () => [usda("Barebells bar")]),
      pickFoods: vi.fn(async (items) => (items[0].candidates[0] === "Not it" ? [null] : [0])),
    });
    const { meals } = await run([parsed("protein bar")], d);
    expect(meals[0].items[0].food.name).toBe("Barebells bar");
    expect(d.usdaCandidates).toHaveBeenCalled();
    expect(d.estimateFood).not.toHaveBeenCalled();
  });

  it("checks branded foods before generic ones when a brand is named", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async () => [usda("Milk, reduced fat")]),
      brandedFoods: vi.fn(async () => [usda("ULTRA-FILTERED MILK", 50, { brand: "Fairlife" })]),
    });
    const { meals } = await run([parsed("milk", { brand: "Fairlife", quantity: 240 })], d);
    expect(meals[0].items[0].food.brand).toBe("Fairlife");
    expect(d.brandedFoods).toHaveBeenCalledWith("Fairlife milk", "Fairlife");
    expect(d.usdaCandidates).not.toHaveBeenCalled();
  });

  it("doesn't repeat the brand in the search when the food already names it", async () => {
    const d = deps({ brandedFoods: vi.fn(async () => [usda("Barebells bar")]) });
    await run([parsed("barebells protein bar", { brand: "Barebells" })], d);
    expect(d.brandedFoods).toHaveBeenCalledWith("barebells protein bar", "Barebells");
  });

  it("picks branded and generic items together in one AI call", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async () => [usda("Bananas, raw")]),
      brandedFoods: vi.fn(async () => [usda("PROTEIN BAR", 360, { brand: "Barebells" })]),
    });
    const { meals } = await run([parsed("protein bar", { brand: "Barebells" }), parsed("banana")], d);
    expect(d.pickFoods).toHaveBeenCalledTimes(1);
    expect(meals[0].items.map((i) => i.food.name)).toEqual(["PROTEIN BAR", "Bananas, raw"]);
    expect(d.brandedFoods).toHaveBeenCalledTimes(1);
  });

  it("uses a generic food when no branded product is the one they named", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async () => [usda("Yogurt, Greek, plain, nonfat")]),
      brandedFoods: vi.fn(async () => [usda("STRAWBERRY YOGURT", 90, { brand: "Oikos" })]),
      pickFoods: vi.fn(async (items) => items.map((item: { candidates: string[] }) => (item.candidates[0].includes("STRAWBERRY") ? null : 0))),
    });
    const { meals } = await run([parsed("plain greek yogurt", { brand: "Oikos" })], d);
    expect(meals[0].items[0].food.name).toBe("Yogurt, Greek, plain, nonfat");
    expect(d.pickFoods).toHaveBeenCalledTimes(2);
    expect(d.brandedFoods).toHaveBeenCalledTimes(1);
  });

  it("goes to generic foods when the branded search finds nothing", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Milk, whole")]) });
    const { meals } = await run([parsed("milk", { brand: "Store brand" })], d);
    expect(meals[0].items[0].food.name).toBe("Milk, whole");
    expect(d.brandedFoods).toHaveBeenCalledTimes(1);
    expect(d.pickFoods).toHaveBeenCalledTimes(1);
  });

  it("uses the label's serving size for a branded food", async () => {
    const bar = usda("PROTEIN BAR", 360, { brand: "Barebells", portions: [{ label: "serving", grams: 55 }, { label: "bar", grams: 55 }] });
    const d = deps({ brandedFoods: vi.fn(async () => [bar]) });
    const { meals } = await run([parsed("protein bar", { brand: "Barebells", quantity: 2, unit: "bars" })], d);
    expect(meals[0].items[0].grams).toBe(110);
  });

  it("builds a dish from database ingredients before estimating", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async (q) => (q === "local curry" ? [] : [usda(q)])),
      buildDish: vi.fn(async () => [{ food: "rice" }, { food: "chicken" }]),
    });
    const { meals } = await run([parsed("local curry", { quantity: 1, unit: "serving" })], d);
    const items = meals[0].items;
    expect(items.map((i) => i.food.name)).toEqual(["rice", "chicken"]);
    expect(items.map((i) => i.grams)).toEqual([null, null]);
    expect(items[0].dish).toBe("local curry");
    expect(items[0].food.trust).toBe("estimated");
    expect(d.estimateFood).not.toHaveBeenCalled();
  });

  it("won't build a dish if any part is missing from the database", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async (q) => (q === "rice" ? [usda("rice")] : [])),
      buildDish: vi.fn(async () => [{ food: "rice" }, { food: "mystery" }]),
      estimateFood: vi.fn(async () => estimate),
    });
    const { meals } = await run([parsed("local curry")], d);
    expect(meals[0].items[0].food.trust).toBe("rough");
  });

  it("uses an AI estimate only when everything else found nothing, and marks it rough", async () => {
    const d = deps({ estimateFood: vi.fn(async () => estimate) });
    const { meals } = await run([parsed("unknown snack", { quantity: null, unit: "serving" })], d);
    const item = meals[0].items[0];
    expect(item.food.trust).toBe("rough");
    expect(item.food.newFood).toEqual({ source: "custom", sourceId: null });
    expect(item.grams).toBeNull();
    expect(item.needsAmount).toBe(true);
    expect(item.assumptions).toContain("AI estimate, not from a database");
  });

  it("rejects an impossible AI estimate", async () => {
    const d = deps({ estimateFood: vi.fn(async () => ({ ...estimate, kcal_per_100g: 5000 })) });
    const { meals, unresolved } = await run([parsed("broken")], d);
    expect(meals).toEqual([]);
    expect(unresolved).toEqual(["broken"]);
  });

  it("still shows the top database match if the AI picker fails", async () => {
    const d = deps({
      usdaCandidates: vi.fn(async () => [usda("Top match")]),
      pickFoods: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    const { meals } = await run([parsed("apple")], d);
    expect(meals[0].items[0].food.name).toBe("Top match");
    expect(meals[0].items[0].assumptions).toContain("Best match. Tap to check");
    expect(d.estimateFood).not.toHaveBeenCalled();
  });
});

describe("restaurant food", () => {
  const page: RestaurantResult = { found: true, name: "Deluxe Sandwich", chain: "Chick-fil-A", url: "https://chick-fil-a.com/menu/deluxe", kcal: 490, protein_g: 32, carbs_g: 40, fat_g: 22, serving_grams: null, adjusted: false };
  const sandwich = parsed("chicken sandwich", { phrase: "a chicken sandwich", restaurant: "Chick-fil-A", quantity: 1, unit: "serving" });

  it("uses the chain's own numbers, keeps the link, and totals what the chain lists", async () => {
    const d = deps({ lookupRestaurant: vi.fn(async () => page) });
    const { meals } = await run([sandwich], d);
    const item = meals[0].items[0];
    expect(item.food.trust).toBe("verified");
    expect(item.food.sourceUrl).toBe(page.url);
    expect(item.food.newFood?.source).toBe("restaurant");
    expect((item.food.kcal * item.grams!) / 100).toBeCloseTo(490, 0);
  });

  it("keeps the serving weight, so logging the saved dish later gives the same calories", async () => {
    const d = deps({ lookupRestaurant: vi.fn(async () => page) });
    const first = (await run([sandwich], d)).meals[0].items[0];
    const saved = { ...first.food, id: "00000000-0000-4000-8000-000000000002", newFood: null };

    const later = deps({ lastChoice: vi.fn(async () => saved) });
    const second = (await run([sandwich], later)).meals[0].items[0];
    expect((second.food.kcal * second.grams!) / 100).toBeCloseTo(490, 0);
    expect(second.assumptions).toEqual([]);
  });

  it("marks order changes as adjusted", async () => {
    const d = deps({ lookupRestaurant: vi.fn(async () => ({ ...page, adjusted: true })) });
    const { meals } = await run([{ ...sandwich, modifications: ["no cheese"] }], d);
    expect(meals[0].items[0].adjusted).toBe(true);
    expect(meals[0].items[0].food.name).toContain("no cheese");
  });

  it("falls back to the normal order when the chain's page isn't found", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Chicken sandwich")]) });
    const { meals } = await run([sandwich], d);
    expect(meals[0].items[0].food.name).toBe("Chicken sandwich");
  });
});

describe("wrong units from the parser", () => {
  it("trusts a weight stated in digits over the parser's unit", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Yogurt, Greek")]) });
    const bad = parsed("greek yogurt", { phrase: "170 grams of plain greek yogurt", quantity: 170, unit: "serving" });
    const { meals } = await run([bad], d);
    expect(meals[0].items[0].grams).toBe(170);
  });
  it("understands the ways people write weights", () => {
    const of = (phrase: string) => withStatedWeight(parsed("x", { phrase, unit: "serving" }));
    expect(of("60g oats")).toMatchObject({ quantity: 60, unit: "g" });
    expect(of("2.5 oz cheese")).toMatchObject({ quantity: 2.5, unit: "oz" });
    expect(of("1 kilo of rice")).toMatchObject({ quantity: 1, unit: "kilo" });
    expect(of("300 mil of milk")).toMatchObject({ quantity: 300, unit: "mil" });
    expect(of("300 milliliters of milk")).toMatchObject({ quantity: 300, unit: "milliliters" });
  });
  it("empties a large count of servings, which is a total with its unit lost", () => {
    expect(withStatedWeight(parsed("milk", { phrase: "three hundred of milk", quantity: 300, unit: "serving" })).quantity).toBeNull();
  });
  it("empties an amount nobody said", () => {
    expect(withStatedWeight(parsed("ground beef", { quantity: 1, unit: "serving" })).quantity).toBeNull();
    expect(withStatedWeight(parsed("banana", { phrase: "a banana", quantity: 1, unit: "serving" })).quantity).toBe(1);
  });
  it("multiplies a size by the count said with it", () => {
    const of = (phrase: string, quantity = 2) => withStatedWeight(parsed("x", { phrase, quantity, unit: "scoop" }));
    expect(of("two 30 g scoops")).toMatchObject({ quantity: 60, unit: "g" });
    expect(of("2 x 150g yogurts")).toMatchObject({ quantity: 300, unit: "g" });
    expect(of("3 scoops, 30 g each", 3)).toMatchObject({ quantity: 90, unit: "g" });
    expect(of("a 30 g scoop", 1)).toMatchObject({ quantity: 30, unit: "g" });
  });
  it("doesn't read a nutrient amount as the food's weight", () => {
    for (const phrase of ["shake with 25 g protein", "a 20g protein bar", "bar with 10 g of sugar, not much"]) {
      const item = parsed("x", { phrase, quantity: 1, unit: "bar" });
      expect(withStatedWeight(item)).toEqual(item);
    }
    expect(withStatedWeight(parsed("x", { phrase: "30 g protein powder", quantity: 1, unit: "scoop" })).quantity).toBe(30);
    expect(withStatedWeight(parsed("x", { phrase: "150 g fat free yogurt", quantity: 1, unit: "cup" })).quantity).toBe(150);
  });
  it("still allows a small count of servings", () => {
    const item = parsed("x", { phrase: "two servings", quantity: 2, unit: "serving" });
    expect(withStatedWeight(item)).toEqual(item);
  });
  it("leaves other amounts to the parser", () => {
    const item = parsed("egg", { phrase: "2 large eggs", quantity: 2, unit: "large" });
    expect(withStatedWeight(item)).toEqual(item);
    const glass = parsed("water", { phrase: "2 glasses", quantity: 2, unit: "glass" });
    expect(withStatedWeight(glass)).toEqual(glass);
  });
  it("flags an amount too large to be likely, unless they said a weight", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Yogurt", 100, { portions: [{ label: "tub", grams: 900 }] })]) });
    const huge = parsed("yogurt", { phrase: "5 tubs of yogurt", quantity: 5, unit: "tub" });
    expect((await run([huge], d)).meals[0].items[0].assumptions[0]).toMatch(/looks high/);
    const kilo = parsed("rice", { phrase: "3 kilos of rice", quantity: 3, unit: "kg" });
    expect((await run([kilo], d)).meals[0].items[0].assumptions).toEqual([]);
  });
});

describe("no guessed portions", () => {
  const beef = () => [usda("Beef, ground, raw", 250, { portions: [{ label: "serving", grams: 112 }] })];

  it("leaves the amount empty when none was said, even if the food has a serving size", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => beef()) });
    const { meals } = await run([parsed("ground beef", { quantity: null, unit: "serving" })], d);
    expect(meals[0].items[0]).toMatchObject({ quantity: null, unit: "g", grams: null, needsAmount: true });
  });

  it("uses one label serving for a branded product when no amount was said", async () => {
    const yogurt = usda("GREEK NONFAT YOGURT", 87, { brand: "GREAT VALUE", portions: [{ label: "serving", grams: 150 }, { label: "container", grams: 150 }] });
    const d = deps({ brandedFoods: vi.fn(async () => [yogurt]) });
    const item = (await run([parsed("greek yogurt", { brand: "Great Value", quantity: null, unit: "serving" })], d)).meals[0].items[0];
    expect(item).toMatchObject({ quantity: 1, unit: "container", grams: 150 });
    expect(item.needsAmount).toBeUndefined();
    expect(item.assumptions).toContain("Assumed 1 container. Check amount");
  });

  it("falls back to the label's serving when it names no household size", async () => {
    const bar = usda("PROTEIN BAR", 360, { brand: "Barebells", portions: [{ label: "serving", grams: 55 }] });
    const d = deps({ brandedFoods: vi.fn(async () => [bar]) });
    const item = (await run([parsed("protein bar", { brand: "Barebells", quantity: null, unit: "serving" })], d)).meals[0].items[0];
    expect(item).toMatchObject({ quantity: 1, unit: "serving", grams: 55 });
    expect(item.assumptions).toContain("Assumed 1 serving. Check amount");
  });

  it("leaves the amount empty for a unit with no known size", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Whey")]) });
    const item = (await run([parsed("whey", { phrase: "one scoop of whey", quantity: 1, unit: "scoop" })], d)).meals[0].items[0];
    expect(item.grams).toBeNull();
    expect(item.assumptions).toContain("No known size for 1 scoop");
  });

  const handful = parsed("blackberries", { phrase: "1 handful of black berries", quantity: 2, unit: "handful" });
  const berries = () => deps({ usdaCandidates: vi.fn(async () => [usda("Blackberries, raw", 43)]), estimateSizes: vi.fn(async () => [30]) });

  it("has the AI estimate a size the database doesn't have, and says so", async () => {
    const d = berries();
    const item = (await run([handful], d)).meals[0].items[0];
    expect(item).toMatchObject({ quantity: 2, unit: "handful", grams: 60, sizeEstimate: { unit: "handful", grams: 30 } });
    expect(item.needsAmount).toBeUndefined();
    expect(item.assumptions).toEqual(["AI estimated weight. Check amount"]);
    expect(item).not.toHaveProperty("unsized");
    // The weight is estimated, but the nutrition is still the database's.
    expect(item.food).toMatchObject({ kcal: 43, trust: "verified" });
    expect(d.estimateSizes).toHaveBeenCalledWith([{ phrase: "1 handful of black berries", food: "Blackberries, raw", unit: "handful" }]);
  });

  it("asks once for every unsized amount, across meals", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Food")]), estimateSizes: vi.fn(async () => [30, 40]) });
    const meal = (when: "breakfast" | "lunch") => ({ when: "today" as const, meal: when, items: [handful] });
    const { meals } = await resolveMeals({ meals: [meal("breakfast"), meal("lunch")] }, context, d);
    expect(d.estimateSizes).toHaveBeenCalledTimes(1);
    expect(meals.map((m) => m.items[0].grams)).toEqual([60, 80]);
  });

  it("never asks for a size when no amount was said or the database has one", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Peanut butter", 600, { portions: [{ label: "tbsp", grams: 16 }] })]) });
    const items = (await run([parsed("peanut butter", { quantity: null, unit: "serving" }), parsed("jam", { quantity: 1, unit: "tsp" }), parsed("rice")], d)).meals[0].items;
    expect(items.map((i) => i.grams)).toEqual([null, 5.3, 100]);
    expect(d.estimateSizes).not.toHaveBeenCalled();
  });

  it("keeps the brand warning ahead of the size estimate", async () => {
    const item = (await run([{ ...handful, brand: "Driscoll's" }], berries())).meals[0].items[0];
    expect(item.assumptions.map((a) => a.slice(-12))).toEqual([". Check food", "Check amount"]);
  });

  it("leaves the box empty when the estimate fails or isn't believable", async () => {
    for (const estimateSizes of [async () => [0], async () => [50000], async () => [null], async () => Promise.reject(new Error("down"))]) {
      const d = deps({ usdaCandidates: vi.fn(async () => [usda("Blackberries")]), estimateSizes });
      const item = (await run([handful], d)).meals[0].items[0];
      expect(item).toMatchObject({ quantity: null, grams: null, needsAmount: true });
      expect(item).not.toHaveProperty("unsized");
    }
  });

  it("leaves a restaurant item empty without a count", async () => {
    const found: RestaurantResult = { found: true, name: "Fries", chain: "McDonald's", url: "https://mcdonalds.com/fries", kcal: 320, protein_g: 5, carbs_g: 43, fat_g: 15, serving_grams: null, adjusted: false };
    const d = deps({ lookupRestaurant: vi.fn(async () => found) });
    const item = (await run([parsed("fries", { restaurant: "McDonald's", quantity: null, unit: "serving" })], d)).meals[0].items[0];
    expect(item).toMatchObject({ quantity: null, unit: "serving", grams: null });
  });
});

describe("named brands", () => {
  const generic = usda("Yogurt, Greek, plain");
  const chobani = usda("PLAIN GREEK YOGURT", 60, { brand: "Chobani" });
  const yogurt = parsed("greek yogurt", { brand: "Chobani" });

  it("skips a saved phrase and a last choice from another brand", async () => {
    const d = deps({
      alias: vi.fn(async () => ({ food: generic, defaultGrams: null })),
      lastChoice: vi.fn(async () => generic),
      brandedFoods: vi.fn(async () => [chobani]),
    });
    expect((await run([yogurt], d)).meals[0].items[0].food.brand).toBe("Chobani");
  });

  it("never offers another brand's product as theirs, and says when theirs wasn't found", async () => {
    const d = deps({
      brandedFoods: vi.fn(async () => [usda("SEA QUEST EGG HUNT", 100, { brand: "BEE" })]),
      usdaCandidates: vi.fn(async () => [usda("Snacks, protein bar")]),
    });
    const item = (await run([parsed("protein bar", { brand: "Quest" })], d)).meals[0].items[0];
    expect(item.food.name).toBe("Snacks, protein bar");
    expect(item.assumptions[0]).toBe("Quest not found. Check food");
  });
});

describe("withBroaderSearch", () => {
  it("finds a food USDA words differently, so no AI estimate is needed", async () => {
    const search = vi.fn(async (q: string) => (q === "butter" ? [usda("Butter, without salt")] : []));
    const found = await withBroaderSearch("unsalted butter", search);
    expect(found.map((f) => f.name)).toEqual(["Butter, without salt"]);
  });
  it("doesn't search more when the full phrase found plenty", async () => {
    const search = vi.fn(async () => ["a", "b", "c", "d", "e"].map((n) => usda(n)));
    await withBroaderSearch("whole milk", search);
    expect(search).toHaveBeenCalledTimes(1);
  });
  it("lists the full phrase's matches first, without repeats", async () => {
    const search = vi.fn(async (q: string) => (q === "salmon fillet" ? [usda("Salmon fillet")] : [usda("Salmon fillet"), usda(q)]));
    const found = await withBroaderSearch("salmon fillet", search);
    expect(found.map((f) => f.name)).toEqual(["Salmon fillet", "salmon", "fillet"]);
  });
});

describe("meals", () => {
  it("infers the meal from the clock when none was said", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Apple")]) });
    const { meals } = await run([parsed("apple")], d);
    expect(meals[0].mealType).toBe("breakfast");
  });

  it("uses the meal the person picked over the clock", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Apple")]) });
    const { meals } = await resolveMeals({ meals: [{ when: "today", meal: null, items: [parsed("apple")] }] }, { ...context, mealType: "dinner" }, d);
    expect(meals[0].mealType).toBe("dinner");
  });

  it("lets a meal named in the words win over the picked one", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Apple")]) });
    const { meals } = await resolveMeals({ meals: [{ when: "today", meal: "lunch", items: [parsed("apple")] }] }, { ...context, mealType: "dinner" }, d);
    expect(meals[0].mealType).toBe("lunch");
  });

  it("keeps what they said, and handles yesterday", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Apple")]) });
    const { meals } = await run([parsed("apple")], d, "yesterday", "lunch");
    expect(meals[0].mealType).toBe("lunch");
    expect(meals[0].eatenOn).toBe("2026-11-04");
  });

  it("gives each meal its own id, so retrying one can't duplicate another", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [usda("Apple")]) });
    const { meals } = await resolveMeals(
      { meals: [{ when: "today", meal: "breakfast", items: [parsed("oats")] }, { when: "today", meal: "lunch", items: [parsed("wrap")] }] },
      context,
      d,
    );
    expect(meals).toHaveLength(2);
    expect(meals[0].clientId).not.toBe(meals[1].clientId);
  });

  it("reports food it couldn't place, rather than dropping it silently", async () => {
    const d = deps({ estimateFood: vi.fn(async () => { throw new Error("down"); }) });
    const { unresolved } = await run([parsed("mystery")], d);
    expect(unresolved).toEqual(["mystery"]);
  });
});

describe("sizedMatch", () => {
  const peanut = (name: string, extra: Partial<DraftFood> = {}) => usda(name, 600, { protein: 24, carbs: 22, fat: 50, ...extra });
  const tbsp = { portions: [{ label: "tbsp", grams: 16 }] };
  const bare = peanut("Peanut butter, creamy");
  const said = parsed("peanut butter", { quantity: 1, unit: "tsp" });

  it("takes the size from a near-identical entry, without asking the AI", async () => {
    const d = deps({ usdaCandidates: vi.fn(async () => [bare, peanut("Peanut butter, smooth style", tbsp)]) });
    const item = (await run([said], d)).meals[0].items[0];
    expect(item).toMatchObject({ grams: 5.3, food: { name: "Peanut butter, smooth style" } });
    expect(d.estimateSizes).not.toHaveBeenCalled();
  });

  it("won't swap to a different food or a different version to get a size", () => {
    const reducedFat = peanut("Peanut butter, reduced fat", { ...tbsp, kcal: 520, carbs: 36, fat: 34 });
    const candy = peanut("Candies, peanut butter cups", tbsp);
    const branded = peanut("Peanut butter, crunchy", { ...tbsp, brand: "Jif" });
    const lowSodium = peanut("Peanut butter, reduced sodium", tbsp);
    expect(sizedMatch(bare, [bare, reducedFat, candy, branded, lowSodium, peanut("Peanut butter, chunk style", tbsp)], said)).toBe(bare);
  });

  it("keeps the match when it already has the size, or no size is needed", () => {
    const own = peanut("Peanut butter, natural", tbsp);
    const other = peanut("Peanut butter, smooth", tbsp);
    expect(sizedMatch(own, [other, own], said)).toBe(own);
    expect(sizedMatch(bare, [bare, other], parsed("peanut butter"))).toBe(bare);
    expect(sizedMatch(bare, [bare, other], parsed("peanut butter", { quantity: null, unit: "serving" }))).toBe(bare);
  });
});

describe("candidateLabel", () => {
  it("adds the brand and the label serving so similar products can be told apart", () => {
    const food = usda("GREEK NONFAT YOGURT", 60, { brand: "Oikos", portions: [{ label: "serving", grams: 150 }, { label: "container", grams: 150 }] });
    expect(candidateLabel(food)).toBe("Oikos · GREEK NONFAT YOGURT (1 container, 150 g)");
  });

  it("shows ml for a drink and skips a brand the name already has", () => {
    const food = usda("FAIRLIFE 2% MILK", 50, { brand: "Fairlife", densityGPerMl: 1, portions: [{ label: "serving", grams: 240 }] });
    expect(candidateLabel(food)).toBe("FAIRLIFE 2% MILK (serving 240 ml)");
  });

  it("doesn't call a serving of several units one of them", () => {
    const food = usda("HIGH PROTEIN MILK SHAKE", 71, { brand: "Core Power", densityGPerMl: 1, portions: [{ label: "serving", grams: 340 }, { label: "fl oz", grams: 29.6 }] });
    expect(candidateLabel(food)).toBe("Core Power · HIGH PROTEIN MILK SHAKE (serving 340 ml)");
  });

  it("leaves a generic food's name as it is", () => {
    expect(candidateLabel(usda("Milk, whole", 61, { portions: [{ label: "cup", grams: 244 }] }))).toBe("Milk, whole");
  });
});
