import Link from "next/link";
import { DayBreakdown } from "@/components/day-breakdown";
import { FlipCard } from "@/components/flip-card";
import { MealIdeas } from "@/components/meal-ideas";
import { MonthActivity } from "@/components/month-activity";
import { MonthView } from "@/components/month-view";
import { PageSlide } from "@/components/page-slide";
import { CaloriesRing, MacroBar } from "@/components/progress";
import { PageTitle } from "@/components/ui";
import { WindowTitle } from "@/components/window-title";
import { localDate } from "@/lib/date";
import { loadFirstMealDate, loadMonth, loadToday, totals } from "@/lib/day";
import { hourIn } from "@/lib/logging/clock";
import { planMealIdeas } from "@/lib/meal-ideas";
import { monthRange } from "@/lib/month";
import { requireProfile } from "@/lib/profile";

export default async function TodayPage() {
  const { userId, name, timezone } = await requireProfile();
  const today = localDate(timezone);
  const [{ goal, meals }, month, firstLogged] = await Promise.all([loadToday(userId, timezone), loadMonth(userId, today), loadFirstMealDate(userId)]);
  const day = totals(meals);
  const ideas = goal
    ? planMealIdeas(
        { kcal: goal.kcal - day.kcal, protein: Number(goal.protein_g) - day.protein, carbs: Number(goal.carbs_g) - day.carbs, fat: Number(goal.fat_g) - day.fat },
        hourIn(timezone),
        meals.filter((meal) => meal.log_entries.length).map((meal) => meal.meal_type),
      )
    : null;
  const todayWindow = (
    <>
      <WindowTitle>Today</WindowTitle>
      <DayBreakdown goal={goal} meals={meals} back="/" empty="Nothing logged yet." />
    </>
  );

  return (
    <PageSlide>
      <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-3 px-4 pt-[max(env(safe-area-inset-top),0.5rem)] pb-3 lg:grid lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] lg:gap-6 lg:p-6">
        <div className="flex shrink-0 flex-col gap-3">
          <PageTitle>Hi, {name}</PageTitle>
          {goal ? (
            <FlipCard label="Today's food" openLabel="See what you ate today" cardClassName="flex items-center gap-3 rounded-lg border border-border p-3" window={todayWindow}>
              <div className="w-28 shrink-0 min-[360px]:w-32 lg:w-40 [@media(min-height:720px)]:w-40">
                <CaloriesRing eaten={day.kcal} target={goal.kcal} />
              </div>
              <section aria-label="Macros" className="min-w-0 flex-1 space-y-2">
                <MacroBar label="Protein" eaten={day.protein} target={Number(goal.protein_g)} color="var(--data-protein)" />
                <MacroBar label="Carbs" eaten={day.carbs} target={Number(goal.carbs_g)} color="var(--data-carbs)" />
                <MacroBar label="Fat" eaten={day.fat} target={Number(goal.fat_g)} color="var(--data-fat)" />
                {day.hasEstimates ? <p className="text-xs text-muted">Includes estimates</p> : null}
              </section>
            </FlipCard>
          ) : (
            <>
              <p className="text-muted">
                Your targets start tomorrow in your time zone. <Link href="/me/goals" className="underline underline-offset-4">Review your goals</Link>
              </p>
              <FlipCard label="Today's food" openLabel="See what you ate today" cardClassName="flex items-baseline justify-between gap-3 rounded-lg border border-border p-3 text-sm" window={todayWindow}>
                <h2 className="font-medium">Eaten today</h2>
                <span className="text-muted tabular-nums">{Math.round(day.kcal).toLocaleString("en-US")} kcal</span>
              </FlipCard>
            </>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:gap-6">
          <section aria-label="This month" className="shrink-0">
            <FlipCard
              label="History"
              openLabel="Open the month calendar"
              cardClassName="rounded-lg border border-border p-3"
              window={<MonthView today={today} months={monthRange(today, firstLogged)} />}
            >
              <MonthActivity today={today} eaten={month.eaten} targetOn={month.targetOn} />
            </FlipCard>
          </section>
          {ideas && goal ? <MealIdeas ideas={ideas} kcalLeft={goal.kcal - day.kcal} /> : null}
        </div>
      </div>
    </PageSlide>
  );
}
