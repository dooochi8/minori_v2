import { isAiFeatureId, type AiFeatureId } from "../../domain/ai/feature.js";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const EARLIEST_YEAR = 2000;

declare const jstDateBrand: unique symbol;
export type JstDate = string & { readonly [jstDateBrand]: true };

export interface AiRunHistoryFilter {
  readonly featureId: AiFeatureId | null;
  readonly from: JstDate | null;
  readonly to: JstDate | null;
}

export interface AiRunHistoryFilterInput {
  readonly featureId: string | null;
  readonly from: string | null;
  readonly to: string | null;
}

export interface AiRunHistoryUpdatedRange {
  readonly updatedFrom: string | null;
  readonly updatedBefore: string | null;
}

function utcMidnightMs(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

function isJstDate(value: string): value is JstDate {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(utcMidnightMs(value));
  return date.getUTCFullYear() >= EARLIEST_YEAR && date.toISOString().slice(0, 10) === value;
}

function parseJstDate(value: string | null): JstDate | null | undefined {
  if (value === null) return null;
  return isJstDate(value) ? value : undefined;
}

export function parseAiRunHistoryFilter(input: AiRunHistoryFilterInput): AiRunHistoryFilter | null {
  const featureId = input.featureId === null ? null : isAiFeatureId(input.featureId) ? input.featureId : undefined;
  const from = parseJstDate(input.from);
  const to = parseJstDate(input.to);
  if (featureId === undefined || from === undefined || to === undefined) return null;
  if (from !== null && to !== null && from > to) return null;
  return { featureId, from, to };
}

export function sameAiRunHistoryFilter(
  left: { readonly featureId: unknown; readonly from: unknown; readonly to: unknown },
  right: AiRunHistoryFilter,
): boolean {
  return left.featureId === right.featureId && left.from === right.from && left.to === right.to;
}

function jstDayStart(date: JstDate | null, dayOffset: number): string | null {
  return date === null ? null : new Date(utcMidnightMs(date) + dayOffset * DAY_MS - JST_OFFSET_MS).toISOString();
}

export function aiRunHistoryUpdatedRange(filter: AiRunHistoryFilter): AiRunHistoryUpdatedRange {
  return { updatedFrom: jstDayStart(filter.from, 0), updatedBefore: jstDayStart(filter.to, 1) };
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
