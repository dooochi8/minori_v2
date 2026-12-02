import {
  isAiFeatureId,
  isAiRunHistoryFilter,
  isJstDate,
  sameAiRunHistoryFilter,
  type AiRunHistoryFilter,
} from "./history-filter.js";

const MAX_RUN_ID_LENGTH = 128;
const MAX_CURSOR_LENGTH = 512;

export interface AiRunHistoryCursor {
  readonly updatedAt: string;
  readonly runId: string;
  readonly filter: AiRunHistoryFilter;
}

function isCanonicalUtc(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(Date.parse(value)).toISOString() === value
  );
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
  if (!isCanonicalUtc(cursor.updatedAt) || !isRunId(cursor.runId) || !isAiRunHistoryFilter(cursor.filter)) {
    throw new Error("AI Run history cursor is invalid");
  }
  const encoded = encodeBase64Url(JSON.stringify({
    v: 2,
    updatedAt: cursor.updatedAt,
    runId: cursor.runId,
    featureId: cursor.filter.featureId,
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
    const candidate = parsed as {
      v?: unknown;
      updatedAt?: unknown;
      runId?: unknown;
      featureId?: unknown;
      from?: unknown;
      to?: unknown;
    };
    if (
      candidate.v !== 2 ||
      !isCanonicalUtc(candidate.updatedAt) ||
      !isRunId(candidate.runId) ||
      !(candidate.featureId === null || isAiFeatureId(candidate.featureId)) ||
      !(candidate.from === null || isJstDate(candidate.from)) ||
      !(candidate.to === null || isJstDate(candidate.to))
    ) {
      return null;
    }
    const filter = { featureId: candidate.featureId, from: candidate.from, to: candidate.to };
    return isAiRunHistoryFilter(filter) && sameAiRunHistoryFilter(filter, expectedFilter)
      ? { updatedAt: candidate.updatedAt, runId: candidate.runId, filter }
      : null;
  } catch {
    return null;
  }
}
