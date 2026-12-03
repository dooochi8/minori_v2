import { isCanonicalUtc } from "./canonical-utc.js";
import { sameAiRunHistoryFilter, type AiRunHistoryFilter } from "./history-filter.js";

const CURSOR_VERSION = 3;
const NO_FILTER_FIELDS = { feature: null, from: null, to: null } as const;

interface CursorFields {
  readonly v?: unknown;
  readonly updatedAt?: unknown;
  readonly runId?: unknown;
  readonly feature?: unknown;
  readonly featureId?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
}

function filterFields(candidate: CursorFields): { feature: unknown; from: unknown; to: unknown } | null {
  switch (candidate.v) {
    case 1:
      return NO_FILTER_FIELDS;
    case 2:
      return candidate.featureId === null && candidate.from === null && candidate.to === null ? NO_FILTER_FIELDS : null;
    case CURSOR_VERSION:
      return { feature: candidate.feature, from: candidate.from, to: candidate.to };
    default:
      return null;
  }
}

const MAX_RUN_ID_LENGTH = 128;
const MAX_CURSOR_LENGTH = 512;

export interface AiRunHistoryCursor {
  readonly updatedAt: string;
  readonly runId: string;
  readonly filter: AiRunHistoryFilter;
}

function isRunId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_RUN_ID_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodeBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  try {
    const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function encodeAiRunHistoryCursor(cursor: AiRunHistoryCursor): string {
  if (!isCanonicalUtc(cursor.updatedAt) || !isRunId(cursor.runId)) {
    throw new Error("AI Run history cursor is invalid");
  }
  const encoded = encodeBase64Url(JSON.stringify({
    v: CURSOR_VERSION,
    updatedAt: cursor.updatedAt,
    runId: cursor.runId,
    feature: cursor.filter.feature,
    from: cursor.filter.from,
    to: cursor.filter.to,
  }));
  if (encoded.length > MAX_CURSOR_LENGTH) {
    throw new Error("AI Run history cursor is too large");
  }
  return encoded;
}

export function decodeAiRunHistoryCursor(
  value: unknown,
  expectedFilter: AiRunHistoryFilter,
): AiRunHistoryCursor | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_CURSOR_LENGTH) {
    return null;
  }
  const decoded = decodeBase64Url(value);
  if (decoded === null) return null;
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const candidate: CursorFields = parsed;
    const filter = filterFields(candidate);
    if (
      filter === null ||
      !isCanonicalUtc(candidate.updatedAt) ||
      !isRunId(candidate.runId) ||
      !sameAiRunHistoryFilter(filter, expectedFilter)
    ) {
      return null;
    }
    return { updatedAt: candidate.updatedAt, runId: candidate.runId, filter: expectedFilter };
  } catch {
    return null;
  }
}
