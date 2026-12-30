import { AI_RUN_REQUEST_MAX_BYTES } from "./run-input.js";
import { DRAFT_VERSIONS_MAX_BYTES, TEXT_HTTP_MAX_BYTES } from "./text-generation.js";

export const NATIVE_CLIENT_HEADER = "x-minori-client";
export const NATIVE_CLIENT_ID = "ios-native-bridge";
export const NATIVE_SESSION_TOKEN_HEADER = "set-auth-token";
export const NATIVE_BRIDGE_PLUGIN = "MinoriNativeHttp";

export const NATIVE_BRIDGE_IDENTIFIER_MAX_LENGTH = 256;
export const NATIVE_BRIDGE_IDENTIFIER_PUNCTUATION = "._:-";
export const NATIVE_BRIDGE_POSITIVE_INTEGER_MAX_DIGITS = 9;
export const NATIVE_BRIDGE_ERROR_STATUSES = [400, 401, 403, 404, 409, 410, 412, 413, 415, 422, 429, 503] as const;
export const NATIVE_BRIDGE_CREDENTIAL_KEYS = [
  "token",
  "sessiontoken",
  "session_token",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "set-auth-token",
  "set-cookie",
  "cookie",
  "authorization",
] as const;

export type NativeBridgeResponseKind = "session-issue" | "session-read" | "session-end" | "json";
export type NativeBridgeRequestHeader = "idempotency-key" | "x-minori-organization-id";
export type NativeBridgeParamValue = "identifier" | "positive-integer";
export type NativeBridgePathPart = string | { readonly param: string; readonly value: NativeBridgeParamValue };

interface NativeBridgeOperationBase {
  readonly id: string;
  readonly path: readonly NativeBridgePathPart[];
  readonly query: Readonly<Record<string, readonly string[]>>;
  readonly headers: readonly NativeBridgeRequestHeader[];
  readonly successStatus: 200 | 201 | 202;
  readonly response: NativeBridgeResponseKind;
  readonly maxResponseBytes: number;
}

export interface NativeBridgeReadOperation extends NativeBridgeOperationBase {
  readonly method: "GET";
  readonly body: "none";
  readonly maxRequestBytes: 0;
}

export interface NativeBridgeWriteOperation extends NativeBridgeOperationBase {
  readonly method: "POST" | "PUT";
  readonly body: "json" | "optional-json";
  readonly maxRequestBytes: number;
}

export type NativeBridgeOperation = NativeBridgeReadOperation | NativeBridgeWriteOperation;

const NO_HEADERS: readonly NativeBridgeRequestHeader[] = [];
const ORGANIZATION: readonly NativeBridgeRequestHeader[] = ["x-minori-organization-id"];
const ORGANIZATION_MUTATION: readonly NativeBridgeRequestHeader[] = ["x-minori-organization-id", "idempotency-key"];
const SMALL_JSON_BODY_BYTES = 4_096;
const JSON_RESPONSE_BYTES = 256 * 1_024;

const POSITIVE_INTEGER_PARAM_SUFFIX = "#";

function pathPart(part: string): NativeBridgePathPart {
  if (!part.startsWith(":")) return part;
  const name = part.slice(1);
  return name.endsWith(POSITIVE_INTEGER_PARAM_SUFFIX)
    ? { param: name.slice(0, -POSITIVE_INTEGER_PARAM_SUFFIX.length), value: "positive-integer" }
    : { param: name, value: "identifier" };
}

function pathParts(path: string): readonly NativeBridgePathPart[] {
  return path.split("/").slice(1).map(pathPart);
}

interface ReadOptions {
  readonly query?: NativeBridgeOperationBase["query"];
  readonly maxResponseBytes?: number;
}

interface WriteOptions {
  readonly method?: NativeBridgeWriteOperation["method"];
  readonly body?: NativeBridgeWriteOperation["body"];
  readonly successStatus?: NativeBridgeOperationBase["successStatus"];
  readonly maxRequestBytes?: number;
  readonly maxResponseBytes?: number;
}

function read(
  id: string,
  path: string,
  headers: readonly NativeBridgeRequestHeader[],
  response: NativeBridgeResponseKind,
  options: ReadOptions = {},
): NativeBridgeReadOperation {
  return {
    id,
    method: "GET",
    path: pathParts(path),
    query: options.query ?? {},
    headers,
    body: "none",
    successStatus: 200,
    response,
    maxRequestBytes: 0,
    maxResponseBytes: options.maxResponseBytes ?? JSON_RESPONSE_BYTES,
  };
}

function write(
  id: string,
  path: string,
  headers: readonly NativeBridgeRequestHeader[],
  response: NativeBridgeResponseKind,
  options: WriteOptions = {},
): NativeBridgeWriteOperation {
  return {
    id,
    method: options.method ?? "POST",
    path: pathParts(path),
    query: {},
    headers,
    body: options.body ?? "json",
    successStatus: options.successStatus ?? 200,
    response,
    maxRequestBytes: options.maxRequestBytes ?? SMALL_JSON_BODY_BYTES,
    maxResponseBytes: options.maxResponseBytes ?? JSON_RESPONSE_BYTES,
  };
}

const authRead = (id: string, path: string, response: NativeBridgeResponseKind) => read(id, path, NO_HEADERS, response);
const authWrite = (id: string, path: string, response: NativeBridgeResponseKind) => write(id, path, NO_HEADERS, response);
const organizationRead = (id: string, path: string, options?: ReadOptions) => read(id, path, ORGANIZATION, "json", options);
const organizationWrite = (id: string, path: string, options?: WriteOptions) =>
  write(id, path, ORGANIZATION_MUTATION, "json", options);

export const NATIVE_BRIDGE_OPERATIONS: readonly NativeBridgeOperation[] = [
  authWrite("auth.signIn", "/api/auth/sign-in/email", "session-issue"),
  authRead("auth.getSession", "/api/auth/get-session", "session-read"),
  authWrite("auth.signOut", "/api/auth/sign-out", "session-end"),
  authWrite("auth.sessionActivity", "/api/auth/session/activity", "json"),
  organizationRead("organizations.list", "/api/v1/organizations"),
  organizationRead("features.list", "/api/v1/features"),
  organizationRead("homeApps.get", "/api/v1/user-preferences/home-apps"),
  organizationRead("consents.list", "/api/v1/consents"),
  organizationWrite("consents.record", "/api/v1/consents", { successStatus: 201 }),
  organizationWrite("aiRuns.create", "/api/v1/organizations/:organizationId/ai-runs", {
    successStatus: 202,
    maxRequestBytes: AI_RUN_REQUEST_MAX_BYTES,
  }),
  organizationRead("aiRuns.get", "/api/v1/ai-runs/:runId", {
    query: { include: ["detail"] },
    maxResponseBytes: TEXT_HTTP_MAX_BYTES,
  }),
  organizationWrite("drafts.create", "/api/v1/artifacts/:artifactId/drafts", {
    body: "optional-json",
    successStatus: 201,
    maxRequestBytes: TEXT_HTTP_MAX_BYTES,
    maxResponseBytes: TEXT_HTTP_MAX_BYTES,
  }),
  organizationRead("drafts.get", "/api/v1/drafts/:draftId", { maxResponseBytes: TEXT_HTTP_MAX_BYTES }),
  organizationWrite("drafts.update", "/api/v1/drafts/:draftId", {
    method: "PUT",
    maxRequestBytes: TEXT_HTTP_MAX_BYTES,
    maxResponseBytes: TEXT_HTTP_MAX_BYTES,
  }),
  organizationRead("drafts.versions", "/api/v1/drafts/:draftId/versions", { maxResponseBytes: DRAFT_VERSIONS_MAX_BYTES }),
  organizationWrite("drafts.restore", "/api/v1/drafts/:draftId/versions/:version#/restore", { maxResponseBytes: TEXT_HTTP_MAX_BYTES }),
];

export interface NativeBridgeMatch {
  readonly operation: NativeBridgeOperation;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
}

const escapedPunctuation = NATIVE_BRIDGE_IDENTIFIER_PUNCTUATION.replace(/[-\\\]^]/gu, "\\$&");
const identifier = new RegExp(
  `^[A-Za-z0-9][A-Za-z0-9${escapedPunctuation}]{0,${NATIVE_BRIDGE_IDENTIFIER_MAX_LENGTH - 1}}$`,
  "u",
);

const positiveInteger = new RegExp(`^[1-9][0-9]{0,${NATIVE_BRIDGE_POSITIVE_INTEGER_MAX_DIGITS - 1}}$`, "u");

export function isNativeBridgeIdentifier(value: string): boolean {
  return identifier.test(value);
}

const PARAM_VALUE_CHECKS: Readonly<Record<NativeBridgeParamValue, RegExp>> = {
  identifier,
  "positive-integer": positiveInteger,
};

function decodeParam(segment: string, value: NativeBridgeParamValue): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }
  return PARAM_VALUE_CHECKS[value].test(decoded) && encodeURIComponent(decoded) === segment ? decoded : null;
}

function matchPath(
  operation: NativeBridgeOperation,
  segments: readonly string[],
): Readonly<Record<string, string>> | null {
  if (segments.length !== operation.path.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of operation.path.entries()) {
    const segment = segments[index] ?? "";
    if (typeof part === "string") {
      if (segment !== part) return null;
      continue;
    }
    const decoded = decodeParam(segment, part.value);
    if (decoded === null) return null;
    params[part.param] = decoded;
  }
  return params;
}

function matchQuery(
  operation: NativeBridgeOperation,
  search: URLSearchParams,
): Readonly<Record<string, string>> | null {
  const query: Record<string, string> = {};
  for (const [key, value] of search) {
    const allowed = Object.hasOwn(operation.query, key) ? operation.query[key] : undefined;
    if (allowed === undefined || !allowed.includes(value) || Object.hasOwn(query, key)) return null;
    query[key] = value;
  }
  return query;
}

export function matchNativeBridgeOperation(method: string, pathname: string, search: URLSearchParams): NativeBridgeMatch | null {
  if (!pathname.startsWith("/")) return null;
  const segments = pathname.slice(1).split("/");
  for (const candidate of NATIVE_BRIDGE_OPERATIONS) {
    if (candidate.method !== method) continue;
    const params = matchPath(candidate, segments);
    if (params === null) continue;
    const query = matchQuery(candidate, search);
    return query === null ? null : { operation: candidate, params, query };
  }
  return null;
}
