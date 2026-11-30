import { randomUUID } from "node:crypto";
import type { Estimate, ParsedItem, ParsedMeals, RestaurantResult } from "../ai/schemas";
import { addDays, mealFromHour, type MealType } from "./clock";
import { isWeightUnit, servingToPer100g, toGrams } from "./amounts";
import { brandMatches } from "./brand";
import type { DraftFood, DraftItem, DraftMeal } from "./types";

/** Everything resolving needs from the outside world, so tests can supply it. */
export type ResolveDeps = {
  alias(phrase: string): Promise<{ food: DraftFood; defaultGrams: number | null } | null>;
  lastChoice(parsedFood: string): Promise<DraftFood | null>;
  savedFoods(query: string): Promise<DraftFood[]>;
  /** Should already include any broader search; see withBroaderSearch. */
  usdaCandidates(query: string): Promise<DraftFood[]>;
  brandedFoods(query: string, brand?: string | null): Promise<DraftFood[]>;
  pickFoods(items: { phrase: string; food: string; candidates: string[] }[]): Promise<(number | null)[]>;
  lookupRestaurant(item: { phrase: string; chain: string; modifications: string[] }): Promise<RestaurantResult | null>;
  buildDish(phrase: string): Promise<{ food: string }[]>;
  estimateFood(phrase: string): Promise<Estimate>;
  estimateSizes(items: { phrase: string; food: string; unit: string }[]): Promise<(number | null)[]>;
};

/** mealType is the one the person picked; a meal named in their words still wins. */
export type ResolveContext = { today: string; hour: number; source: "voice" | "text"; transcript: string; mealType?: MealType };

const normalize = (text: string) => text.trim().toLowerCase();

const MIN_CANDIDATES = 5;
const MIN_WORD_LENGTH = 3;

/**
 * USDA words things its own way ("Butter, without salt"), so a search for every
 * word can miss a food the database has. Searching word by word finds it, which
 * keeps an AI estimate from being used for a food that's really in the database.
 */
export async function withBroaderSearch(query: string, search: (q: string) => Promise<DraftFood[]>): Promise<DraftFood[]> {
  const exact = await search(query);
  const words = normalize(query).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= MIN_WORD_LENGTH);
  if (exact.length >= MIN_CANDIDATES || words.length < 2) return exact;

  const broader = await Promise.all(words.map(search));
  const seen = new Set<string>();
  return [...exact, ...broader.flat()].filter((food) => {
    if (seen.has(food.name)) return false;
    seen.add(food.name);
    return true;
  });
}

const SPOKEN_MEASURE = /(\d+(?:\.\d+)?)\s*(kilograms?|kilos?|kg|grams?|gr|g|ounces?|oz|pounds?|lbs?|lb|milliliters?|millilitres?|mils?|mls?|ml|liters?|litres?|l)\b/gi;
const MEASURED_UNITS = /^(g|gr|grams?|kg|kilos?|kilograms?|oz|ounces?|lb|lbs|pounds?|ml|mls?|mils?|milliliters?|millilitres?|l|liters?|litres?)$/i;
const LARGEST_LIKELY_GRAMS = 2000;
const LARGEST_LIKELY_COUNT = 20;

/** "25 g protein" or "30g protein bar" says what's in it, not what it weighs. */
const NUTRIENT_AFTER = /^\s*(?:of\s+)?(?:protein|carbs?|carbohydrates?|fat|sugars?|fib(?:er|re))(?=\s*$|\s*[,.;)]|\s+(?:bar|shake|drink|per|in|each)\b)/i;
const COUNT_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
/** The count in "two 30 g scoops" or "2 x 150 g". */
const COUNT_BEFORE = new RegExp(`(?:^|\\s)(\\d{1,2}|${Object.keys(COUNT_WORDS).join("|")})\\s*(?:x|×|\\s)\\s*$`, "i");
const SOUNDS_COUNTED = new RegExp(`\\d|\\b(?:a|an|one|half|quarter|third|couple|dozen|single|double|triple|servings?|${Object.keys(COUNT_WORDS).join("|")})\\b`, "i");

function statedWeight(item: ParsedItem): { quantity: number; unit: string } | null {
  for (const match of item.phrase.matchAll(SPOKEN_MEASURE)) {
    const after = item.phrase.slice(match.index + match[0].length);
    if (NUTRIENT_AFTER.test(after)) continue;
    const counted = COUNT_BEFORE.exec(item.phrase.slice(0, match.index))?.[1].toLowerCase();
    let count = counted ? (COUNT_WORDS[counted] ?? Number(counted)) : 1;
    if (/\beach\b/i.test(after) && item.quantity !== null && item.quantity <= LARGEST_LIKELY_COUNT) count = item.quantity;
    return { quantity: Math.round(Number(match[1]) * count * 100) / 100, unit: match[2].toLowerCase() };
  }
  return null;
}

/**
 * The parser occasionally returns the wrong amount. A weight or volume stated in
 * digits is unambiguous, so it overrides the parser. An amount nobody said is
 * removed, so the person fills it in.
 */
export function withStatedWeight(item: ParsedItem): ParsedItem {
  if (MEASURED_UNITS.test(item.unit.trim())) return item;
  const stated = statedWeight(item);
  if (stated) return { ...item, ...stated };
  if (item.unit.trim().toLowerCase() !== "serving" || item.quantity === null) return item;
  // "Serving" is the parser's word for no amount. A large number of them is a
  // total weight with its unit lost, and words with no count never gave one.
  if (item.quantity > LARGEST_LIKELY_COUNT || !SOUNDS_COUNTED.test(item.phrase)) return { ...item, quantity: null };
  return item;
}

/** unsized is an amount they said whose unit has no known weight yet. */
type Amount = { quantity: number | null; unit: string; grams: number | null; assumption: string | null; unsized?: { quantity: number; unit: string } };
type ResolvedItem = DraftItem & { unsized?: Amount["unsized"] };

/** An amount for the person to fill in, in grams unless the food only counts servings. */
const blank = (unit = "g", assumption: string | null = null): Amount => ({ quantity: null, unit, grams: null, assumption });

/**
 * A packaged product's label serving, in its own words ("1 container") when the
 * label gives them. Only branded foods count: their portions come from the label.
 */
function labelServing(food: DraftFood): { label: string; grams: number } | null {
  if (!food.brand) return null;
  const serving = food.portions.find((p) => p.label === "serving");
  if (!serving) return null;
  return food.portions.find((p) => p.label !== "serving") ?? serving;
}

function amountFor(parsed: ParsedItem, food: DraftFood, savedGrams: number | null): Amount {
  const { quantity, unit } = parsed;
  // With no amount said, an amount they saved fills it, then a packaged
  // product's label serving. Anything else is left for them to fill in.
  if (quantity === null) {
    if (savedGrams) return { quantity: 1, unit, grams: savedGrams, assumption: null };
    const label = labelServing(food);
    if (label) return { quantity: 1, unit: label.label, grams: label.grams, assumption: `Assumed 1 ${label.label}. Check amount` };
    return blank();
  }
  const { grams, assumption } = toGrams(quantity, unit, food, savedGrams);
  if (grams !== null) return { quantity, unit, grams, assumption };
  return { ...blank("g", unit.trim().toLowerCase() === "serving" ? null : `No known size for 1 ${unit}`), unsized: { quantity, unit: unit.trim().slice(0, 40) || "serving" } };
}

const looksHigh = (grams: number, unit: string) => grams > LARGEST_LIKELY_GRAMS && !MEASURED_UNITS.test(unit.trim());
const looksHighNote = (grams: number) => `${Math.round(grams)} g looks high. Check this amount`;

const LARGEST_UNIT_GRAMS = 2000;
const LARGEST_GRAMS = 100000;

/**
 * They said an amount, such as "a handful", and nothing real says what that
 * unit weighs, so the AI estimates the weight and the item says so. Nutrition
 * still comes from the food. An amount nobody said stays empty.
 */
async function fillSizes(items: ResolvedItem[], deps: ResolveDeps): Promise<void> {
  const waiting = items.filter((item) => item.unsized);
  if (waiting.length === 0) return;
  let sizes: (number | null)[] = [];
  try {
    sizes = await deps.estimateSizes(waiting.map((item) => ({ phrase: item.phrase ?? "", food: item.food.name, unit: item.unsized!.unit })));
  } catch {
    // The amount boxes stay empty for the person to fill in.
  }
  waiting.forEach((item, i) => {
    const { quantity, unit } = item.unsized!;
    delete item.unsized;
    const each = sizes[i];
    if (typeof each !== "number" || !(each > 0) || each > LARGEST_UNIT_GRAMS) return;
    const grams = Math.round(quantity * each * 10) / 10;
    if (!(grams > 0) || grams > LARGEST_GRAMS) return;

    item.quantity = quantity;
    item.unit = unit;
    item.grams = grams;
    delete item.needsAmount;
    item.sizeEstimate = { unit, grams: each };
    const others = item.assumptions.filter((assumption) => !assumption.startsWith("No known size"));
    // A wrong food matters more than a rough weight, so that warning stays first.
    const at = others[0]?.endsWith("not found. Check food") ? 1 : 0;
    others.splice(at, 0, "AI estimated weight. Check amount");
    if (looksHigh(grams, unit)) others.unshift(looksHighNote(grams));
    item.assumptions = others;
  });
}

function itemFrom(
  parsed: ParsedItem,
  food: DraftFood,
  options: { defaultGrams?: number | null; assumptions?: string[]; adjusted?: boolean; amount?: Amount; dish?: string | null } = {},
): ResolvedItem {
  const { quantity, unit, grams, assumption, unsized } = options.amount ?? amountFor(parsed, food, options.defaultGrams ?? null);
  const assumptions = [...(options.assumptions ?? parsed.assumptions)];
  if (assumption) assumptions.push(assumption);
  // A generic stand-in for a named brand is never passed off as the brand.
  if (parsed.brand && !brandMatches(food, parsed.brand)) assumptions.unshift(`${parsed.brand} not found. Check food`);
  if (grams !== null && looksHigh(grams, unit)) assumptions.unshift(looksHighNote(grams));
  return {
    key: randomUUID(),
    phrase: parsed.phrase,
    parsedFood: normalize(parsed.food),
    dish: options.dish ?? null,
    quantity,
    unit,
    grams,
    ...(grams === null ? { needsAmount: true } : {}),
    ...(unsized ? { unsized } : {}),
    food,
    adjusted: options.adjusted ?? false,
    corrected: false,
    assumptions,
  };
}

const notInDatabase = (name: string, brand: string | null, trust: DraftFood["trust"], sourceUrl: string | null, source: "custom" | "restaurant", macros: { kcal: number; protein: number; carbs: number; fat: number }): DraftFood => ({
  id: null,
  name,
  brand,
  trust,
  sourceUrl,
  ...macros,
  densityGPerMl: null,
  portions: [],
  newFood: { source, sourceId: null },
});

/** The chain's official numbers. Macros from the web must still look like food. */
function restaurantItem(parsed: ParsedItem, found: RestaurantResult): DraftItem | null {
  if (found.kcal === null || found.protein_g === null || found.carbs_g === null || found.fat_g === null || !found.name || !found.url) return null;
  const values = [found.kcal, found.protein_g, found.carbs_g, found.fat_g];
  if (values.some((n) => !Number.isFinite(n) || n < 0) || found.kcal > 10000) return null;

  const { grams, per100g } = servingToPer100g(
    { kcal: found.kcal, protein: found.protein_g, carbs: found.carbs_g, fat: found.fat_g },
    found.serving_grams,
  );
  const name = found.adjusted && parsed.modifications.length ? `${found.name} (${parsed.modifications.join(", ")})` : found.name;
  const food: DraftFood = {
    ...notInDatabase(name, found.chain ?? parsed.restaurant, "verified", found.url, "restaurant", per100g),
    portions: [{ label: "serving", grams }],
  };
  return itemFrom(parsed, food, {
    adjusted: found.adjusted,
    amount: restaurantAmount(parsed, grams, Boolean(found.serving_grams && found.serving_grams === grams)),
    assumptions: found.adjusted ? ["Adjusted for your order changes"] : [],
  });
}

/** Counts are the chain's servings. A weight only works if the chain publishes one. */
function restaurantAmount(parsed: ParsedItem, servingGrams: number, weightPublished: boolean): Amount {
  if (parsed.quantity === null) return blank("serving");
  if (isWeightUnit(parsed.unit)) {
    if (!weightPublished) return blank("serving", "Serving weight isn't published");
    const { grams } = toGrams(parsed.quantity, parsed.unit, { densityGPerMl: null, portions: [] });
    return { quantity: parsed.quantity, unit: parsed.unit, grams, assumption: null };
  }
  return { quantity: parsed.quantity, unit: "serving", grams: Math.round(parsed.quantity * servingGrams * 10) / 10, assumption: null };
}

async function buildFromIngredients(parsed: ParsedItem, deps: ResolveDeps): Promise<DraftItem[] | null> {
  let parts: { food: string }[];
  try {
    parts = await deps.buildDish(parsed.phrase);
  } catch {
    return null;
  }
  if (parts.length === 0) return null;

  const candidates = await Promise.all(parts.map((part) => deps.usdaCandidates(part.food)));
  // Every part must come from the database, or the numbers wouldn't be sourced.
  if (candidates.some((list) => list.length === 0)) return null;

  let picks: (number | null)[];
  try {
    picks = await deps.pickFoods(parts.map((part, i) => ({ phrase: part.food, food: part.food, candidates: candidates[i].map((c) => c.name) })));
  } catch {
    return null;
  }
  if (picks.some((pick) => pick === null)) return null;

  return parts.map((part, i) => {
    const food = candidates[i][picks[i]!];
    const partial = { ...parsed, phrase: part.food, food: part.food, brand: null, assumptions: [] };
    // The ingredients are a suggestion; how much of each is theirs to say.
    return itemFrom(partial, { ...food, trust: "estimated" }, { amount: blank(), dish: parsed.food, assumptions: [`Part of ${parsed.food}`] });
  });
}

async function roughEstimate(parsed: ParsedItem, deps: ResolveDeps): Promise<DraftItem | null> {
  let estimate: Estimate;
  try {
    estimate = await deps.estimateFood(parsed.phrase);
  } catch {
    return null;
  }
  const values = [estimate.kcal_per_100g, estimate.protein_per_100g, estimate.carbs_per_100g, estimate.fat_per_100g];
  if (values.some((n) => !Number.isFinite(n) || n < 0) || estimate.kcal_per_100g > 1000 || estimate.protein_per_100g > 100 || estimate.carbs_per_100g > 100 || estimate.fat_per_100g > 100) {
    return null;
  }
  const food: DraftFood = notInDatabase(parsed.food, parsed.brand, "rough", null, "custom", {
    kcal: estimate.kcal_per_100g,
    protein: estimate.protein_per_100g,
    carbs: estimate.carbs_per_100g,
    fat: estimate.fat_per_100g,
  });
  return itemFrom(parsed, food, { assumptions: [...parsed.assumptions, "AI estimate, not from a database"] });
}

/**
 * What the matcher reads for each option. USDA's branded names are often just
 * "GREEK NONFAT YOGURT", so without the brand and the label size the options
 * look the same.
 */
export function candidateLabel(food: DraftFood): string {
  const name = food.brand && !normalize(food.name).includes(normalize(food.brand)) ? `${food.brand} · ${food.name}` : food.name;
  const serving = food.portions.find((portion) => portion.label === "serving");
  if (!serving) return name;
  // Named only when the serving is exactly one of it, such as "1 bar".
  const household = food.portions.find((portion) => portion.label !== "serving" && portion.grams === serving.grams);
  const size = `${serving.grams} ${food.densityGPerMl === 1 ? "ml" : "g"}`;
  return `${name} (${household ? `1 ${household.label}, ${size}` : `serving ${size}`})`;
}

/** How far per-100 g values can differ for two entries to count as the same food. */
const SAME_KCAL_SHARE = 0.1;
const SAME_MACRO_GRAMS = 5;

/** Words that make an entry a version someone has to ask for. */
const SPECIAL_VERSION = /\b(?:reduced|low|light|lite|free|diet|imitation|chunk|chunky|crunchy)\b/gi;
const versionWords = (food: DraftFood) => (food.name.match(SPECIAL_VERSION) ?? []).map(normalize).sort().join();

const foodKind = (food: DraftFood) => normalize(food.name.split(",")[0]);
const macroGap = (a: DraftFood, b: DraftFood) => Math.max(Math.abs(a.protein - b.protein), Math.abs(a.carbs - b.carbs), Math.abs(a.fat - b.fat));

/**
 * USDA lists one food several times, and only some entries have spoon or piece
 * sizes. When the matched one can't weigh the said amount, a near-identical
 * entry that can is used, so the database supplies the size instead of the AI.
 */
export function sizedMatch(picked: DraftFood, candidates: DraftFood[], item: ParsedItem): DraftFood {
  const unit = item.unit.trim();
  const sized = (food: DraftFood) => toGrams(1, unit, food).grams !== null;
  if (item.quantity === null || item.brand || picked.brand || sized(picked)) return picked;
  const same = candidates.filter(
    (food) =>
      !food.brand &&
      foodKind(food) === foodKind(picked) &&
      versionWords(food) === versionWords(picked) &&
      Math.abs(food.kcal - picked.kcal) <= picked.kcal * SAME_KCAL_SHARE &&
      macroGap(food, picked) <= SAME_MACRO_GRAMS &&
      sized(food),
  );
  return same.sort((a, b) => macroGap(a, picked) - macroGap(b, picked))[0] ?? picked;
}

type Pick = { index: number; candidates: DraftFood[]; branded?: boolean };

/** One AI call chooses among database entries for all the items given. */
async function pickAll(needsPick: Pick[], items: ParsedItem[], deps: ResolveDeps): Promise<(number | null)[]> {
  if (needsPick.length === 0) return [];
  try {
    return await deps.pickFoods(
      needsPick.map(({ index, candidates }) => ({ phrase: items[index].phrase, food: items[index].food, candidates: candidates.map(candidateLabel) })),
    );
  } catch {
    // Still from the database, so show the top match and let the person check it.
    for (const { index } of needsPick) items[index] = { ...items[index], assumptions: [...items[index].assumptions, "Best match. Tap to check"] };
    return needsPick.map(() => 0);
  }
}

const brandedQuery = (parsed: ParsedItem) => (parsed.brand && !normalize(parsed.food).includes(normalize(parsed.brand)) ? `${parsed.brand} ${parsed.food}` : parsed.food);

/**
 * The approved order: aliases and saved foods, the chain's official page, then
 * USDA branded before generic USDA when a brand was named (generic first when
 * not), built from ingredients, and an AI estimate only as a last resort.
 */
async function resolveItems(parsedItems: ParsedItem[], deps: ResolveDeps): Promise<DraftItem[][]> {
  const items = parsedItems.map(withStatedWeight);
  const results: (DraftItem[] | null)[] = items.map(() => null);
  const needsPick: Pick[] = [];
  const triedBranded = new Set<number>();
  const savedFor = new Map<number, DraftFood[]>();

  /** Only the named brand's products count as that brand. */
  const brandedFor = async (parsed: ParsedItem) =>
    (await deps.brandedFoods(brandedQuery(parsed), parsed.brand)).filter((food) => !parsed.brand || brandMatches(food, parsed.brand));
  const genericCandidates = async (index: number) => [...(savedFor.get(index) ?? []), ...(await deps.usdaCandidates(items[index].food))];

  await Promise.all(
    items.map(async (parsed, index) => {
      const key = normalize(parsed.food);

      // A saved phrase or an earlier choice can't override a brand they named.
      const rightBrand = (food: DraftFood) => !parsed.brand || brandMatches(food, parsed.brand);

      const alias = (await deps.alias(key)) ?? (await deps.alias(normalize(parsed.phrase)));
      if (alias && rightBrand(alias.food)) {
        results[index] = [itemFrom(parsed, alias.food, { defaultGrams: alias.defaultGrams, assumptions: [] })];
        return;
      }

      const last = await deps.lastChoice(key);
      if (last && rightBrand(last)) {
        results[index] = [itemFrom(parsed, last, { assumptions: parsed.assumptions.length ? ["Used your last choice"] : [] })];
        return;
      }

      const saved = await deps.savedFoods(parsed.brand ? `${parsed.food} ${parsed.brand}` : parsed.food);
      const exact = saved.find((food) => normalize(food.name) === key && rightBrand(food));
      if (exact) {
        results[index] = [itemFrom(parsed, exact)];
        return;
      }

      // A chain's own page beats a generic database entry for restaurant food.
      if (parsed.restaurant) {
        const found = await deps.lookupRestaurant({ phrase: parsed.phrase, chain: parsed.restaurant, modifications: parsed.modifications });
        const item = found ? restaurantItem(parsed, found) : null;
        if (item) {
          results[index] = [item];
          return;
        }
      }

      savedFor.set(index, saved);

      // A named brand means the label's numbers, not a generic stand-in.
      if (parsed.brand) {
        triedBranded.add(index);
        const branded = await brandedFor(parsed);
        if (branded.length > 0) {
          needsPick.push({ index, candidates: branded, branded: true });
          return;
        }
      }

      const candidates = await genericCandidates(index);
      if (candidates.length > 0) needsPick.push({ index, candidates });
    }),
  );

  const picks = await pickAll(needsPick, items, deps);
  const brandedMisses: number[] = [];
  needsPick.forEach(({ index, candidates, branded }, i) => {
    const pick = picks[i];
    if (pick !== null) results[index] = [itemFrom(items[index], sizedMatch(candidates[pick], candidates, items[index]))];
    else if (branded) brandedMisses.push(index);
  });

  // No branded product was the one they named, so try the generic foods.
  if (brandedMisses.length > 0) {
    const fallback = (await Promise.all(brandedMisses.map(async (index) => ({ index, candidates: await genericCandidates(index) })))).filter(
      (pick) => pick.candidates.length > 0,
    );
    const second = await pickAll(fallback, items, deps);
    fallback.forEach(({ index, candidates }, i) => {
      const pick = second[i];
      if (pick !== null) results[index] = [itemFrom(items[index], sizedMatch(candidates[pick], candidates, items[index]))];
    });
  }

  await Promise.all(
    items.map(async (parsed, index) => {
      if (results[index]) return;

      const branded = triedBranded.has(index) ? [] : await brandedFor(parsed);
      if (branded.length > 0) {
        let pick: number | null = null;
        try {
          [pick] = await deps.pickFoods([{ phrase: parsed.phrase, food: parsed.food, candidates: branded.map(candidateLabel) }]);
        } catch {
          pick = null;
        }
        if (pick !== null) {
          results[index] = [itemFrom(parsed, branded[pick])];
          return;
        }
      }

      const dish = await buildFromIngredients(parsed, deps);
      if (dish) {
        results[index] = dish;
        return;
      }

      const rough = await roughEstimate(parsed, deps);
      if (rough) results[index] = [rough];
    }),
  );

  return results.map((result) => result ?? []);
}

export async function resolveMeals(parsed: ParsedMeals, context: ResolveContext, deps: ResolveDeps): Promise<{ meals: DraftMeal[]; unresolved: string[] }> {
  const unresolved: string[] = [];
  const meals: DraftMeal[] = [];
  const allItems: ResolvedItem[] = [];

  for (const meal of parsed.meals) {
    const resolved = await resolveItems(meal.items, deps);
    resolved.forEach((list, i) => {
      if (list.length === 0) unresolved.push(meal.items[i].phrase);
    });
    const items = resolved.flat();
    if (items.length === 0) continue;
    allItems.push(...items);
    const mealType: MealType = meal.meal ?? context.mealType ?? mealFromHour(context.hour);
    meals.push({
      clientId: randomUUID(),
      eatenOn: meal.when === "yesterday" ? addDays(context.today, -1) : context.today,
      mealType,
      source: context.source,
      transcript: context.transcript,
      items,
    });
  }
  await fillSizes(allItems, deps);
  return { meals, unresolved };
}
