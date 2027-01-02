import { jstDateAfterDays } from "@minori/contracts";

import { aiRunPhase, type AiRunHistoryPage } from "../ai-results/model.js";

export const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;

export type WeekDay = Readonly<{
  date: string;
  weekday: (typeof WEEKDAYS)[number];
  timing: "past" | "today" | "future";
  completed: number | null;
}>;

export type HomeWeek = Readonly<{
  days: readonly WeekDay[];
  total: number;
  today: number | null;
  atLeast: boolean;
}>;

function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % WEEKDAYS.length;
}

function jstDateOf(updatedAt: string): string {
  return jstDateAfterDays(Date.parse(updatedAt), 0);
}

function partlyCountedUntil(page: AiRunHistoryPage, today: string): string | null {
  if (page.nextCursor === null) return null;
  const oldest = page.items.at(-1);
  return oldest === undefined || oldest.pinned ? today : jstDateOf(oldest.updatedAt);
}

export function homeWeek(page: AiRunHistoryPage, now: number): HomeWeek {
  const todayDate = jstDateAfterDays(now, 0);
  const todayIndex = weekdayIndex(todayDate);
  const counts = new Map<string, number>();
  for (const item of page.items) {
    if (aiRunPhase(item) !== "completed") continue;
    const date = jstDateOf(item.updatedAt);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  const partlyUntil = partlyCountedUntil(page, todayDate);
  const days = WEEKDAYS.map((weekday, index): WeekDay => {
    const date = jstDateAfterDays(now, index - todayIndex);
    const completed = counts.get(date) ?? 0;
    return {
      date,
      weekday,
      timing: index === todayIndex ? "today" : index < todayIndex ? "past" : "future",
      completed: completed === 0 && partlyUntil !== null && date <= partlyUntil ? null : completed,
    };
  });
  return {
    days,
    total: days.reduce((sum, day) => sum + (day.completed ?? 0), 0),
    today: days[todayIndex]?.completed ?? null,
    atLeast: partlyUntil !== null && partlyUntil >= jstDateAfterDays(now, -todayIndex),
  };
}
