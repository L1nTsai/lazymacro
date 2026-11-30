import Link from "next/link";
import { MacroBar } from "@/components/progress";
import { TrustBadge } from "@/components/ui";
import { totals, type DayMeal } from "@/lib/day-totals";

const MACROS = [
  ["Protein", "protein", "protein_g", "var(--data-protein)"],
  ["Carbs", "carbs", "carbs_g", "var(--data-carbs)"],
  ["Fat", "fat", "fat_g", "var(--data-fat)"],
] as const;

const number = (value: number) => Math.round(value).toLocaleString("en-US");

type Goal = { kcal: number; protein_g: number | string; carbs_g: number | string; fat_g: number | string } | null;

/** A day's totals, then everything eaten in the order it was logged. */
export function DayBreakdown({ goal, meals, back, empty }: { goal: Goal; meals: DayMeal[]; back: string; empty: string }) {
  const day = totals(meals);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2 border-b border-border px-4 pb-3">
        <p className="text-sm text-muted tabular-nums">
          {number(day.kcal)}
          {goal ? ` of ${number(goal.kcal)}` : ""} kcal
          {day.hasEstimates ? ". Includes estimates" : ""}
        </p>
        {goal ? (
          MACROS.map(([label, key, column, color]) => <MacroBar key={key} label={label} eaten={day[key]} target={Number(goal[column])} color={color} />)
        ) : (
          <p className="text-sm text-muted tabular-nums">
            P {number(day.protein)} g, C {number(day.carbs)} g, F {number(day.fat)} g
          </p>
        )}
      </div>
      <div className="window-scroll min-h-0 flex-1 px-4">
        {day.entries.length ? (
          <ul aria-label="Food eaten" className="divide-y divide-border">
            {day.entries.map((entry) => (
              <li key={entry.id}>
                <Link href={`/meals/entry/${entry.id}?back=${encodeURIComponent(back)}`} transitionTypes={["nav-forward"]} className="flex min-h-16 flex-col justify-center gap-1 py-2 text-sm">
                  <span className="flex items-baseline justify-between gap-4">
                    <span className="truncate font-medium">{entry.foods?.name ?? entry.phrase ?? `${Number(entry.grams)} g`}</span>
                    <span className="shrink-0 text-muted tabular-nums">{number(Number(entry.kcal))} kcal</span>
                  </span>
                  <span><TrustBadge confidence={entry.confidence} /></span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-3 text-sm text-muted">{empty}</p>
        )}
      </div>
    </div>
  );
}
