import { jstDateAfterDays } from "@minori/contracts";

import { aiRunPhase, type AiRunHistoryPage } from "../ai-results/model.js";

export const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;

export type ResultCount = Readonly<{ kind: "exact" | "atLeast"; count: number }>;
export type DayCount = ResultCount | Readonly<{ kind: "unknown" }>;

export type WeekDay = Readonly<{
  date: string;
  weekday: (typeof WEEKDAYS)[number];
  timing: "past" | "today" | "future";
  completed: DayCount;
}>;

export type HomeWeek = Readonly<{
  days: readonly WeekDay[];
  total: ResultCount;
  today: DayCount;
}>;

export function countOf(completed: DayCount): number {
  return completed.kind === "unknown" ? 0 : completed.count;
}

function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % WEEKDAYS.length;
}

function jstDateOf(updatedAt: string): string {
  return jstDateAfterDays(Date.parse(updatedAt), 0);
}

function partlyCountedUntil(page: AiRunHistoryPage, today: string): string | null {
  if (page.skippedIds.length > 0) return today;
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
  const completedOn = (date: string): DayCount => {
    const count = counts.get(date) ?? 0;
    if (partlyUntil === null || date > partlyUntil) return { kind: "exact", count };
    return count === 0 ? { kind: "unknown" } : { kind: "atLeast", count };
  };
  const days = WEEKDAYS.map((weekday, index): WeekDay => {
    const date = jstDateAfterDays(now, index - todayIndex);
    return { date, weekday, timing: index === todayIndex ? "today" : index < todayIndex ? "past" : "future", completed: completedOn(date) };
  });
  return {
    days,
    total: {
      kind: days.every(({ completed }) => completed.kind === "exact") ? "exact" : "atLeast",
      count: days.reduce((sum, { completed }) => sum + countOf(completed), 0),
    },
    today: completedOn(todayDate),
  };
}
