import type { Core6FeatureId } from "./features.js";
import { isNonNegativeInteger, isPositiveInteger } from "./integer.js";
import { hasExactKeys, isOneOf, isRecord } from "./record.js";
import { isApiIdentifier, readKnownIds } from "./wire.js";

export const COST_STOPPED_IMAGE_FEATURE_IDS = ["illust", "nurie"] as const satisfies readonly Core6FeatureId[];
export const COST_STOPPED_SEARCH_FEATURE_IDS = ["ehon"] as const satisfies readonly Core6FeatureId[];
export const COST_STOPPED_FEATURE_IDS = [...COST_STOPPED_IMAGE_FEATURE_IDS, ...COST_STOPPED_SEARCH_FEATURE_IDS] as const;
export type CostStoppedFeatureId = (typeof COST_STOPPED_FEATURE_IDS)[number];

export const JPY_MICROS_PER_YEN = 1_000_000;
export const COST_LINE_MIN_JPY = 1;
export const COST_LINE_MAX_JPY = 10_000;

export interface CostLines {
  readonly warning_jpy: number;
  readonly stop_jpy: number;
}

export const DEFAULT_COST_LINES: CostLines = { warning_jpy: 1_000, stop_jpy: 3_000 };

export const COST_LINES_REACHED = ["warning", "stop"] as const;
export type CostLineReached = (typeof COST_LINES_REACHED)[number];

export interface OrganizationCostLines extends CostLines {
  readonly version: number;
  readonly reached: CostLineReached | null;
  readonly image_reservation_jpy: number | null;
}

export interface OrganizationCostAttention {
  readonly reached: CostLineReached | null;
  readonly stoppedFeatureIds: readonly CostStoppedFeatureId[];
  readonly stopLineBelowOneImage: boolean;
}

export interface CostLinesChangeRequest extends CostLines {
  readonly expected_version: number;
}

export interface ChangedCostLines extends CostLines {
  readonly version: number;
}

export const ORGANIZATION_COST_STOPPED_CODE = "ORGANIZATION_COST_STOPPED";
export const ORGANIZATION_COST_STOPPED_MESSAGE = "この園の今月の利用額が、画像を止める額に達したか、次の1枚で超えます。文章のAppは使えます。";
export const ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE = "この園の今月の利用額が、止める額に達したか、次の1回で超えます。検索しない文章のAppは使えます。";

export function organizationCostStoppedMessage(featureId: Core6FeatureId): string {
  return isOneOf(COST_STOPPED_SEARCH_FEATURE_IDS, featureId) ? ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE : ORGANIZATION_COST_STOPPED_MESSAGE;
}

export type CostLinesErrorCode =
  | "INVALID_REQUEST"
  | "COST_LINES_NOT_ALLOWED"
  | "UNTRUSTED_ORIGIN"
  | "VERIFIED_SESSION_REQUIRED"
  | "COST_LINES_OWNER_REQUIRED"
  | "ORGANIZATION_NOT_FOUND"
  | "COST_LINES_CHANGED"
  | "COST_LINES_UNAVAILABLE";

export function isCostStoppedFeatureId(value: unknown): value is CostStoppedFeatureId {
  return isOneOf(COST_STOPPED_FEATURE_IDS, value);
}

function isLineAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= COST_LINE_MIN_JPY && value <= COST_LINE_MAX_JPY;
}

function isReached(value: unknown): value is CostLineReached | null {
  return value === null || isOneOf(COST_LINES_REACHED, value);
}

function isReachedId(value: unknown): value is string | null {
  return value === null || isApiIdentifier(value);
}

function knownReached(reached: string | null): CostLineReached | null {
  return isOneOf(COST_LINES_REACHED, reached) ? reached : null;
}

export function parseCostLines(warning: unknown, stop: unknown): CostLines | null {
  return isLineAmount(warning) && isLineAmount(stop) && warning <= stop ? { warning_jpy: warning, stop_jpy: stop } : null;
}

export type CostLinesChangeDecoding =
  | Readonly<{ ok: true; request: CostLinesChangeRequest }>
  | Readonly<{ ok: false; code: "INVALID_REQUEST" | "COST_LINES_NOT_ALLOWED" }>;

export function decodeCostLinesChange(value: unknown): CostLinesChangeDecoding {
  if (
    !isRecord(value) || !hasExactKeys(value, ["warning_jpy", "stop_jpy", "expected_version"]) ||
    typeof value.warning_jpy !== "number" || typeof value.stop_jpy !== "number" || !isNonNegativeInteger(value.expected_version)
  ) return { ok: false, code: "INVALID_REQUEST" };
  const lines = parseCostLines(value.warning_jpy, value.stop_jpy);
  return lines === null
    ? { ok: false, code: "COST_LINES_NOT_ALLOWED" }
    : { ok: true, request: { ...lines, expected_version: value.expected_version } };
}

export function decodeChangedCostLines(value: unknown): ChangedCostLines | null {
  if (!isRecord(value) || !hasExactKeys(value, ["warning_jpy", "stop_jpy", "version"])) return null;
  const lines = parseCostLines(value.warning_jpy, value.stop_jpy);
  return lines !== null && isPositiveInteger(value.version) ? { ...lines, version: value.version } : null;
}

export function isOrganizationCostLines(value: unknown): value is OrganizationCostLines {
  return isRecord(value) && hasExactKeys(value, ["warning_jpy", "stop_jpy", "version", "reached", "image_reservation_jpy"]) &&
    parseCostLines(value.warning_jpy, value.stop_jpy) !== null && isNonNegativeInteger(value.version) && isReached(value.reached) &&
    (value.image_reservation_jpy === null || isPositiveInteger(value.image_reservation_jpy));
}

export function decodeOrganizationCostLines(value: unknown): OrganizationCostLines | null {
  if (!isRecord(value) || !isReachedId(value.reached)) return null;
  const lines = { ...value, reached: knownReached(value.reached) };
  return isOrganizationCostLines(lines) ? lines : null;
}

export function decodeOrganizationCostAttention(value: unknown): OrganizationCostAttention | null {
  if (!isRecord(value)) return null;
  const { reached, stopLineBelowOneImage } = value;
  const stoppedFeatureIds = readKnownIds(value.stoppedFeatureIds, isCostStoppedFeatureId);
  if (!isReachedId(reached) || stoppedFeatureIds === null || typeof stopLineBelowOneImage !== "boolean") return null;
  return { reached: knownReached(reached), stoppedFeatureIds, stopLineBelowOneImage };
}
