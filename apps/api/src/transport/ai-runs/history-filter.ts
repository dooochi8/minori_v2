import { AI_FEATURE_IDS, type AiFeatureId } from "./acceptance-router.js";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AiRunHistoryFilter {
  readonly featureId: AiFeatureId | null;
  readonly from: string | null;
  readonly to: string | null;
}

export interface AiRunHistoryUpdatedRange {
  readonly updatedFrom: string | null;
  readonly updatedBefore: string | null;
}

export const NO_AI_RUN_HISTORY_FILTER: AiRunHistoryFilter = { featureId: null, from: null, to: null };

export function isAiFeatureId(value: unknown): value is AiFeatureId {
  return typeof value === "string" && AI_FEATURE_IDS.some((featureId) => featureId === value);
}

function jstMidnightUtcMs(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 2000 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.getTime() - JST_OFFSET_MS;
}

export function isJstDate(value: unknown): value is string {
  return typeof value === "string" && jstMidnightUtcMs(value) !== null;
}

function boundary(date: string | null, offsetMs: number): string | null {
  if (date === null) return null;
  const midnight = jstMidnightUtcMs(date);
  if (midnight === null) throw new Error("AI Run history date is invalid");
  return new Date(midnight + offsetMs).toISOString();
}

export function isAiRunHistoryFilter(value: AiRunHistoryFilter): boolean {
  return (
    (value.featureId === null || isAiFeatureId(value.featureId)) &&
    (value.from === null || isJstDate(value.from)) &&
    (value.to === null || isJstDate(value.to)) &&
    (value.from === null || value.to === null || value.from <= value.to)
  );
}

export function sameAiRunHistoryFilter(left: AiRunHistoryFilter, right: AiRunHistoryFilter): boolean {
  return left.featureId === right.featureId && left.from === right.from && left.to === right.to;
}

export function aiRunHistoryUpdatedRange(filter: AiRunHistoryFilter): AiRunHistoryUpdatedRange {
  return {
    updatedFrom: boundary(filter.from, 0),
    updatedBefore: boundary(filter.to, DAY_MS),
  };
}

export function matchesAiRunHistoryFilter(
  item: { readonly featureId: string; readonly updatedAt: string },
  filter: AiRunHistoryFilter,
): boolean {
  const range = aiRunHistoryUpdatedRange(filter);
  return (
    (filter.featureId === null || item.featureId === filter.featureId) &&
    (range.updatedFrom === null || item.updatedAt >= range.updatedFrom) &&
    (range.updatedBefore === null || item.updatedAt < range.updatedBefore)
  );
}
