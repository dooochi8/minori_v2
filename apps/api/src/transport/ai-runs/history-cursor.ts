import { isCanonicalUtc } from "./canonical-utc.js";
import { sameAiRunHistoryFilter, type AiRunHistoryFilter } from "./history-filter.js";

const CURSOR_VERSION = 4;
const NO_FILTER_FIELDS = { feature: null, from: null, to: null, archived: false } as const;

interface CursorFields {
  readonly v?: unknown;
  readonly updatedAt?: unknown;
  readonly runId?: unknown;
  readonly pinned?: unknown;
  readonly feature?: unknown;
  readonly featureId?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
  readonly archived?: unknown;
}

interface CursorFilterFields {
  readonly feature: unknown;
  readonly from: unknown;
  readonly to: unknown;
  readonly archived: unknown;
}

interface CursorPosition {
  readonly filter: CursorFilterFields;
  readonly pinned: unknown;
}

function cursorPosition(candidate: CursorFields): CursorPosition | null {
  switch (candidate.v) {
    case 1:
      return { filter: NO_FILTER_FIELDS, pinned: false };
    case 2:
      return candidate.featureId === null && candidate.from === null && candidate.to === null
        ? { filter: NO_FILTER_FIELDS, pinned: false }
        : null;
    case 3:
      return { filter: { feature: candidate.feature, from: candidate.from, to: candidate.to, archived: false }, pinned: false };
    case CURSOR_VERSION:
      return {
        filter: { feature: candidate.feature, from: candidate.from, to: candidate.to, archived: candidate.archived },
        pinned: candidate.pinned,
      };
    default:
      return null;
  }
}

const MAX_RUN_ID_LENGTH = 128;
const MAX_CURSOR_LENGTH = 512;

export interface AiRunHistoryCursor {
  readonly pinned: boolean;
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
    pinned: cursor.pinned,
    updatedAt: cursor.updatedAt,
    runId: cursor.runId,
    feature: cursor.filter.feature,
    from: cursor.filter.from,
    to: cursor.filter.to,
    archived: cursor.filter.archived,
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
    const position = cursorPosition(candidate);
    if (
      position === null ||
      typeof position.pinned !== "boolean" ||
      !isCanonicalUtc(candidate.updatedAt) ||
      !isRunId(candidate.runId) ||
      !sameAiRunHistoryFilter(position.filter, expectedFilter)
    ) {
      return null;
    }
    return {
      pinned: position.pinned,
      updatedAt: candidate.updatedAt,
      runId: candidate.runId,
      filter: expectedFilter,
    };
  } catch {
    return null;
  }
}
