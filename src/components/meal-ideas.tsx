import { FlipCard } from "@/components/flip-card";
import { WindowTitle } from "@/components/window-title";
import { MEAL_LABELS } from "@/lib/day";
import type { planMealIdeas } from "@/lib/meal-ideas";

type Idea = ReturnType<typeof planMealIdeas>[number];

const REACHED = "You've reached today's calorie target.";

const IdeaHeading = ({ idea }: { idea: Idea }) => (
  <span className="flex items-baseline justify-between gap-3 text-sm">
    <span className="font-medium">{MEAL_LABELS[idea.type]}</span>
    <span className="shrink-0 text-muted tabular-nums">{idea.kcal.toLocaleString("en-US")} kcal</span>
  </span>
);

const Macros = ({ idea, className = "" }: { idea: Idea; className?: string }) => (
  <span className={`text-xs text-muted tabular-nums ${className}`}>
    P {idea.protein} g&ensp;C {idea.carbs} g&ensp;F {idea.fat} g
  </span>
);

export function MealIdeas({ ideas, kcalLeft }: { ideas: Idea[]; kcalLeft: number }) {
  const left = `${Math.round(kcalLeft).toLocaleString("en-US")} kcal left`;
  return (
    <section aria-label="Meal ideas" className="min-h-0 flex-1">
      <FlipCard
        label="Example meal ideas"
        openLabel="Open meal ideas"
        className="h-full"
        cardClassName="flex h-full flex-col gap-1 rounded-lg border border-border p-3"
        window={
          <>
            <WindowTitle>Example meal ideas</WindowTitle>
            <div className="window-scroll min-h-0 flex-1 px-4 pb-4">
              <p className="text-sm text-muted tabular-nums">{ideas.length ? left : REACHED}</p>
              <ul className="divide-y divide-border">
                {ideas.map((idea) => (
                  <li key={idea.type} className="flex flex-col gap-1 py-3">
                    <IdeaHeading idea={idea} />
                    <span className="text-sm text-muted">{idea.dish}</span>
                    <Macros idea={idea} />
                  </li>
                ))}
              </ul>
              <p className="pt-3 text-sm text-muted">Meal ideas from your fridge aren&apos;t available yet.</p>
            </div>
          </>
        }
      >
        <div className="flex shrink-0 items-baseline justify-between gap-3 text-sm">
          <h2 className="font-medium">Example meal ideas</h2>
          {ideas.length ? <span className="text-muted tabular-nums">{left}</span> : null}
        </div>
        {ideas.length ? (
          // Wrapped rows land in a clipped column, so only whole ideas show on the card.
          <ul className="flex min-h-0 flex-1 flex-col flex-wrap overflow-hidden">
            {ideas.map((idea, i) => (
              <li key={idea.type} className={`flex w-full flex-1 flex-col justify-center py-1 ${i > 0 ? "border-t border-border" : ""}`}>
                <IdeaHeading idea={idea} />
                <span className="truncate text-sm text-muted">{idea.dish}</span>
                <Macros idea={idea} className="[@media(max-height:600px)]:hidden" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{REACHED}</p>
        )}
      </FlipCard>
    </section>
  );
}
