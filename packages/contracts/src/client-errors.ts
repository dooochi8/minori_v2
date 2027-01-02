import { hasExactKeys, isOneOf, isRecord } from "./record.js";
import { holdsUnknownId } from "./wire.js";

export const CLIENT_ERROR_SOURCES = ["render", "window_error", "unhandled_rejection"] as const;
export type ClientErrorSource = (typeof CLIENT_ERROR_SOURCES)[number];

export const CLIENT_ERROR_NAMES = [
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "EvalError",
  "AggregateError",
  "AbortError",
  "QuotaExceededError",
  "NotAllowedError",
  "SecurityError",
  "InvalidStateError",
  "NetworkError",
] as const;
export type ClientErrorName = (typeof CLIENT_ERROR_NAMES)[number];

export const CLIENT_ERROR_CATEGORIES = ["module_load", "route_response", "non_error", "other"] as const;

export const CLIENT_ERROR_KINDS = [...CLIENT_ERROR_NAMES, ...CLIENT_ERROR_CATEGORIES] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export const CLIENT_ERROR_SCREENS = [
  "home",
  "login",
  "register",
  "settings",
  "usage",
  "members",
  "ops",
  "garden-application",
  "invitation",
  "mail",
  "seisaku",
  "nurie",
  "illust",
  "youroku",
  "geki",
  "kotoba",
  "otayori",
  "denwa",
  "hiyari",
  "asobi",
  "hattatsu",
  "ehon",
  "shared-form",
  "image-prep",
  "runs",
  "run",
  "shared",
  "shared-artifact",
  "verify-email",
  "legal",
  "support",
  "not-found",
  "unknown",
] as const;
export type ClientErrorScreen = (typeof CLIENT_ERROR_SCREENS)[number];

export const CLIENT_ERROR_REPORT_PATH = "/api/v1/client-errors";
export const CLIENT_ERROR_REPORT_MAX_BYTES = 256;
export const OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS = 200;

export interface ClientErrorReport {
  readonly source: ClientErrorSource;
  readonly kind: ClientErrorKind;
  readonly screen: ClientErrorScreen;
}

export interface OpsClientErrorGroup extends ClientErrorReport {
  readonly count: number;
}

export function isClientErrorName(value: unknown): value is ClientErrorName {
  return isOneOf(CLIENT_ERROR_NAMES, value);
}

export function isClientErrorScreen(value: unknown): value is ClientErrorScreen {
  return isOneOf(CLIENT_ERROR_SCREENS, value);
}

export function isClientErrorKind(value: unknown): value is ClientErrorKind {
  return isOneOf(CLIENT_ERROR_KINDS, value);
}

export function hasUnknownClientErrorId(value: unknown): boolean {
  return holdsUnknownId(value, {
    source: (source) => isOneOf(CLIENT_ERROR_SOURCES, source),
    kind: isClientErrorKind,
    screen: isClientErrorScreen,
  });
}

export function isClientErrorReport(value: unknown): value is ClientErrorReport {
  return isRecord(value) && hasExactKeys(value, ["source", "kind", "screen"]) &&
    isOneOf(CLIENT_ERROR_SOURCES, value.source) && isClientErrorKind(value.kind) && isClientErrorScreen(value.screen);
}

export function isOpsClientErrorGroup(value: unknown): value is OpsClientErrorGroup {
  if (!isRecord(value) || !hasExactKeys(value, ["source", "kind", "screen", "count"])) return false;
  const { count, ...report } = value;
  return isClientErrorReport(report) && typeof count === "number" && Number.isSafeInteger(count) && count > 0;
}
