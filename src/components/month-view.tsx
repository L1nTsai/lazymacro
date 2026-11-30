"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DayBreakdown } from "@/components/day-breakdown";
import { WindowTitle } from "@/components/window-title";
import { Button, Chevron, FormError } from "@/components/ui";
import type { DayMeal } from "@/lib/day-totals";
import { monthCalendar, type HeatLevel } from "@/lib/month";

type MonthDays = Record<string, { kcal: number; level: HeatLevel }>;
type Day = { targets: Parameters<typeof DayBreakdown>[0]["goal"]; meals: DayMeal[] };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** Loads a page of data, and offers another try if it doesn't arrive. */
function useLoad<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        const body = await response.json();
        if (response.ok) setData(body);
        else setError(body.error);
      } catch {
        if (!controller.signal.aborted) setError("You're offline or the connection dropped.");
      }
    })();
    return () => controller.abort();
  }, [url, attempt]);

  const retry = () => {
    setError(null);
    setAttempt((value) => value + 1);
  };
  return { data, error, retry };
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <FormError message={message} />
      <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
    </div>
  );
}

/** One month as a calendar. Its numbers load when it's about to be seen. */
function Month({ month, today, onPick }: { month: string; today: string; onPick: (date: string) => void }) {
  const section = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  const { days } = monthCalendar(`${month}-01`);
  const future = days[0] > today;
  const { data, error, retry } = useLoad<{ days: MonthDays }>(seen && !future ? `/api/months/${month}` : null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setSeen(true);
      },
      { root: section.current!.parentElement, rootMargin: "200px 0px" },
    );
    observer.observe(section.current!);
    return () => observer.disconnect();
  }, []);

  const title = format(days[0], { month: "long", year: "numeric" });

  return (
    <section ref={section} data-month={month} aria-label={title} className="pt-3 pb-1">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {error ? <LoadError message={error} retry={retry} /> : null}
      <div className="grid grid-cols-7 gap-1">
        {days.map((date, i) => {
          const shape = "flex h-11 items-center justify-center rounded-md text-sm tabular-nums";
          const place = i === 0 ? { gridColumnStart: new Date(`${date}T00:00:00Z`).getUTCDay() + 1 } : undefined;
          if (date > today) {
            return <span key={date} style={place} className={`${shape} border border-border text-muted`}>{i + 1}</span>;
          }
          const logged = data?.days[date];
          const level = logged?.level ?? 0;
          const amount = !data ? "loading" : logged ? `${logged.kcal.toLocaleString("en-US")} kcal` : "nothing logged";
          return (
            <button
              key={date}
              type="button"
              onClick={() => onPick(date)}
              aria-label={`${format(date, { month: "short", day: "numeric", year: "numeric" })}: ${amount}`}
              aria-current={date === today ? "date" : undefined}
              style={{ ...place, ...(level ? { background: `var(--heat-${level})`, color: `var(--on-heat-${level})` } : null) }}
              className={`${shape} ${level ? "" : "bg-track"} ${date === today ? "border-2 border-foreground font-semibold" : ""}`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function PastDay({ date, today, onBack }: { date: string; today: string; onBack: () => void }) {
  const { data, error, retry } = useLoad<Day>(`/api/days/${date}`);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus({ preventScroll: true }), []);

  return (
    <div className="absolute inset-0 flex flex-col bg-background">
      <WindowTitle>
        <button ref={back} type="button" aria-label="Back to the month" onClick={onBack} className="-my-1 mr-1 -ml-3 flex size-11 shrink-0 items-center justify-center">
          <Chevron direction="left" />
        </button>
        {date === today ? "Today" : format(date, { weekday: "short", month: "short", day: "numeric" })}
      </WindowTitle>
      {data ? (
        <DayBreakdown goal={data.targets} meals={data.meals} back="/" empty="Nothing logged this day." />
      ) : (
        <div className="px-4">{error ? <LoadError message={error} retry={retry} /> : <p className="text-sm text-muted">Loading…</p>}</div>
      )}
    </div>
  );
}

/** Every month in a column to scroll through, opening on this one. */
export function MonthView({ today, months }: { today: string; months: string[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);

  // Not a layout effect: the window has to be on screen before it can scroll.
  useEffect(() => {
    const list = scroller.current!;
    const current = list.querySelector<HTMLElement>(`[data-month="${today.slice(0, 7)}"]`)!;
    list.scrollTop = current.offsetTop;
  }, [today]);

  const closeDay = useCallback(() => setPicked(null), []);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div inert={picked !== null} className={`flex min-h-0 flex-1 flex-col ${picked ? "invisible" : ""}`}>
        <WindowTitle>History</WindowTitle>
        <div aria-hidden="true" className="grid shrink-0 grid-cols-7 gap-1 border-b border-border px-4 pb-2 text-center text-xs text-muted">
          {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
        </div>
        <div ref={scroller} role="region" aria-label="Months" tabIndex={0} className="window-scroll relative min-h-0 flex-1 px-4 pb-3">
          {months.map((month) => <Month key={month} month={month} today={today} onPick={setPicked} />)}
        </div>
      </div>
      {picked ? <PastDay date={picked} today={today} onBack={closeDay} /> : null}
    </div>
  );
}
