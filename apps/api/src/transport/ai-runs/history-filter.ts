import { isAiRunFeatureId, type AiRunFeatureId } from "@minori/contracts";

import { isCanonicalUtc, type UtcInstant } from "./canonical-utc.js";

const EARLIEST_INSTANT = "1999-12-31T15:00:00.000Z";
const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/u;

export interface AiRunHistoryFilter {
  readonly feature: AiRunFeatureId | null;
  readonly from: UtcInstant | null;
  readonly to: UtcInstant | null;
  readonly archived: boolean;
}

export interface AiRunHistoryFilterInput {
  readonly feature: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly archived: string | null;
}

function parseArchived(value: string | null): boolean | undefined {
  if (value === null || value === "false") return false;
  return value === "true" ? true : undefined;
}

function hasValidFields(match: RegExpExecArray): boolean {
  const field = (index: number): number => Number(match[index] ?? 0);
  const [year, month, day, hour, minute, second] = [field(1), field(2), field(3), field(4), field(5), field(6)];
  const [offsetHour, offsetMinute] = [field(7), field(8)];
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    local.getUTCFullYear() === year &&
    local.getUTCMonth() === month - 1 &&
    local.getUTCDate() === day &&
    local.getUTCHours() === hour &&
    local.getUTCMinutes() === minute &&
    local.getUTCSeconds() === second &&
    offsetHour <= 23 &&
    offsetMinute <= 59
  );
}

function parseUtcInstant(value: string | null): UtcInstant | null | undefined {
  if (value === null) return null;
  const match = DATE_TIME_PATTERN.exec(value);
  if (match === null || !hasValidFields(match)) return undefined;
  const instant = new Date(Date.parse(value));
  if (instant.getUTCFullYear() > 9999) return undefined;
  const canonical = instant.toISOString();
  return isCanonicalUtc(canonical) && canonical >= EARLIEST_INSTANT ? canonical : undefined;
}

export function parseAiRunHistoryFilter(input: AiRunHistoryFilterInput): AiRunHistoryFilter | null {
  const feature = input.feature === null ? null : isAiRunFeatureId(input.feature) ? input.feature : undefined;
  const from = parseUtcInstant(input.from);
  const to = parseUtcInstant(input.to);
  const archived = parseArchived(input.archived);
  if (feature === undefined || from === undefined || to === undefined || archived === undefined) return null;
  if (from !== null && to !== null && from >= to) return null;
  return { feature, from, to, archived };
}

export function sameAiRunHistoryFilter(
  left: { readonly feature: unknown; readonly from: unknown; readonly to: unknown; readonly archived: unknown },
  right: AiRunHistoryFilter,
): boolean {
  return left.feature === right.feature && left.from === right.from && left.to === right.to &&
    left.archived === right.archived;
}

export function matchesAiRunHistoryFilter(
  item: { readonly featureId: string; readonly updatedAt: string; readonly archived: boolean },
  filter: AiRunHistoryFilter,
): boolean {
  return (
    item.archived === filter.archived &&
    (filter.feature === null || item.featureId === filter.feature) &&
    (filter.from === null || item.updatedAt >= filter.from) &&
    (filter.to === null || item.updatedAt < filter.to)
  );
}
