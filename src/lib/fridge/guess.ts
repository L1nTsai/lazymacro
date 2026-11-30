import type { Location, Shape } from "./types";

// First match wins, so the more specific words come first: "frozen peas" is a
// bag in the freezer, "peanut butter" a jar, and "chicken broth" a carton.
const SHAPE_WORDS: [Shape, RegExp][] = [
  ["jar", /\b(peanut butter|almond butter|jam|jelly|honey|pickles?|salsa|sauce|pesto|mayo|mayonnaise|mustard|spread|kimchi)\b/],
  ["tub", /\b(ice cream|sour cream|cottage cheese)\b/],
  ["can", /\b(canned|can of|cans?|soda|beans, canned|tuna)\b/],
  ["carton", /\b(milk|cream|broth|stock|half and half|creamer|juice)\b/],
  ["eggs", /\beggs?\b/],
  ["tub", /\b(yogh?urt|hummus|tofu|butter|leftovers?|dip|ricotta)\b/],
  ["bag", /\b(frozen|bag|chips|flour|sugar|lentils|nuts|bread|tortillas?|bagels?|spinach|lettuce|greens|kale)\b/],
  ["box", /\b(cereal|pasta|spaghetti|crackers|oats|oatmeal|granola|pizza|waffles|bars?|cheese|rice)\b/],
  ["meat", /\b(chicken|beef|pork|turkey|steak|bacon|sausages?|ham|salmon|fish|shrimp|meat|ground)\b/],
  ["bottle", /\b(water|oil|vinegar|ketchup|dressing|syrup|beer|wine|kombucha|drink|soy)\b/],
  [
    "produce",
    /\b(apples?|bananas?|oranges?|lemons?|limes?|berries|strawberries|blueberries|raspberries|grapes|avocados?|tomato(es)?|onions?|garlic|potato(es)?|carrots?|celery|cucumbers?|peppers?|broccoli|cauliflower|zucchini|squash|mushrooms?|corn|cabbage|peach(es)?|pears?|mango(es)?|melon|pineapple|cilantro|parsley|herbs?|ginger|vegetables?|fruit)\b/,
  ],
];

export function guessShape(name: string): Shape {
  const text = name.toLowerCase();
  return SHAPE_WORDS.find(([, words]) => words.test(text))?.[0] ?? "box";
}

const FROZEN = /\b(frozen|ice cream|popsicles?|ice)\b/;
const SHELF_STABLE = /\b(rice|pasta|spaghetti|cereal|oats|oatmeal|granola|flour|sugar|crackers|chips|canned|lentils|dried|oil|vinegar|honey|peanut butter|bread|bagels?|bananas?|onions?|potato(es)?|garlic|nuts|bars?)\b/;

/** Where groceries usually go. The person can change it on the check list. */
export function guessLocation(name: string, shape: Shape): Location {
  const text = name.toLowerCase();
  if (FROZEN.test(text)) return "freezer";
  if (shape === "can" || SHELF_STABLE.test(text)) return "pantry";
  return "fridge";
}

/** "Yogurt, Greek, plain, nonfat" is too long for a shelf, so keep the start. */
export function shortName(foodName: string): string {
  const parts = foodName.split(",").map((part) => part.trim()).filter(Boolean);
  const head = parts[0] ?? foodName.trim();
  const named = head.length < 12 && parts[1] && parts[1].length < 20 ? `${head}, ${parts[1]}` : head;
  const tidy = named === named.toUpperCase() ? named.toLowerCase() : named;
  return (tidy.charAt(0).toUpperCase() + tidy.slice(1)).slice(0, 80);
}
