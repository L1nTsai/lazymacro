// What a day's food looks like and adds up to. Safe to use in the browser.
import type { MealType } from "./logging/clock";

export type DayEntry = {
  id: string;
  phrase: string | null;
  grams: number | string;
  kcal: number | string;
  protein_g: number | string;
  carbs_g: number | string;
  fat_g: number | string;
  confidence: "verified" | "estimated" | "rough";
  foods: { name: string } | null;
};
export type DayMeal = { id: string; meal_type: MealType; log_entries: DayEntry[] };

export function totals(meals: DayMeal[]) {
  const entries = meals.flatMap((meal) => meal.log_entries);
  const sum = (key: "kcal" | "protein_g" | "carbs_g" | "fat_g") => entries.reduce((total, entry) => total + Number(entry[key]), 0);
  return {
    entries,
    kcal: sum("kcal"),
    protein: sum("protein_g"),
    carbs: sum("carbs_g"),
    fat: sum("fat_g"),
    hasEstimates: entries.some((entry) => entry.confidence !== "verified"),
  };
}
