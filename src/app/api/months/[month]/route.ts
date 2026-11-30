import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { loadMonth } from "@/lib/day";
import { heatLevel, monthCalendar } from "@/lib/month";
import { getUserId } from "@/lib/supabase/server";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Calories and calendar shade for each logged day of a month. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ month: string }> }) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const parsed = month.safeParse((await params).month);
  if (!parsed.success) return NextResponse.json({ error: "Use a month like 2026-11." }, { status: 400 });

  try {
    const { days } = monthCalendar(`${parsed.data}-01`);
    const { eaten, targetOn } = await loadMonth(userId, days[days.length - 1]);
    return NextResponse.json({
      days: Object.fromEntries(
        [...eaten].map(([date, total]) => {
          const kcal = Math.round(total);
          return [date, { kcal, level: heatLevel(kcal, targetOn(date)) }];
        }),
      ),
    });
  } catch (error) {
    console.error("month_load_failed", { message: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ error: "That month didn't load. Try again." }, { status: 500 });
  }
}
