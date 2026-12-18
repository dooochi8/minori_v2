import { TEXT_HTTP_MAX_BYTES } from "./text-generation.js";

export const NATIVE_CLIENT_HEADER = "x-minori-client";
export const NATIVE_CLIENT_ID = "ios-native-bridge";
export const NATIVE_SESSION_TOKEN_HEADER = "set-auth-token";
export const NATIVE_BRIDGE_PLUGIN = "MinoriNativeHttp";

export const NATIVE_BRIDGE_IDENTIFIER_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$";
export const NATIVE_BRIDGE_ERROR_STATUSES = [400, 401, 403, 404, 409, 410, 412, 413, 415, 422, 429, 503] as const;

export type NativeBridgeResponseKind = "session-issue" | "session-read" | "session-end" | "json";
export type NativeBridgeRequestHeader = "idempotency-key" | "x-minori-organization-id";
export type NativeBridgePathPart = string | { readonly param: string };

export interface NativeBridgeOperation {
  readonly id: string;
  readonly method: "GET" | "POST";
  readonly path: readonly NativeBridgePathPart[];
  readonly query: Readonly<Record<string, readonly string[]>>;
  readonly headers: readonly NativeBridgeRequestHeader[];
  readonly body: "none" | "json" | "optional-json";
  readonly successStatus: 200 | 201 | 202;
  readonly response: NativeBridgeResponseKind;
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
}

const ORGANIZATION: readonly NativeBridgeRequestHeader[] = ["x-minori-organization-id"];
const ORGANIZATION_MUTATION: readonly NativeBridgeRequestHeader[] = ["x-minori-organization-id", "idempotency-key"];
const AUTH_BODY_BYTES = 4_096;
const JSON_RESPONSE_BYTES = 256 * 1_024;
export const AI_RUN_REQUEST_MAX_BYTES = 128 * 1_024;

function operation(
  id: string,
  method: NativeBridgeOperation["method"],
  path: string,
  options: Partial<Omit<NativeBridgeOperation, "id" | "method" | "path">> = {},
): NativeBridgeOperation {
  return {
    id,
    method,
    path: path.split("/").slice(1).map((part) => (part.startsWith(":") ? { param: part.slice(1) } : part)),
    query: {},
    headers: path.startsWith("/api/v1/") ? (method === "POST" ? ORGANIZATION_MUTATION : ORGANIZATION) : [],
    body: method === "POST" ? "json" : "none",
    successStatus: 200,
    response: "json",
    maxRequestBytes: method === "POST" ? AUTH_BODY_BYTES : 0,
    maxResponseBytes: JSON_RESPONSE_BYTES,
    ...options,
  };
}

export const NATIVE_BRIDGE_OPERATIONS: readonly NativeBridgeOperation[] = [
  operation("auth.signIn", "POST", "/api/auth/sign-in/email", { response: "session-issue" }),
  operation("auth.getSession", "GET", "/api/auth/get-session", { response: "session-read" }),
  operation("auth.signOut", "POST", "/api/auth/sign-out", { response: "session-end" }),
  operation("auth.sessionActivity", "POST", "/api/auth/session/activity"),
  operation("organizations.list", "GET", "/api/v1/organizations"),
  operation("features.list", "GET", "/api/v1/features"),
  operation("homeApps.get", "GET", "/api/v1/user-preferences/home-apps"),
  operation("consents.list", "GET", "/api/v1/consents"),
  operation("consents.record", "POST", "/api/v1/consents", { successStatus: 201 }),
  operation("aiRuns.create", "POST", "/api/v1/organizations/:organizationId/ai-runs", {
    successStatus: 202,
    maxRequestBytes: AI_RUN_REQUEST_MAX_BYTES,
  }),
  operation("aiRuns.get", "GET", "/api/v1/ai-runs/:runId", { query: { include: ["detail"] } }),
  operation("drafts.create", "POST", "/api/v1/artifacts/:artifactId/drafts", {
    body: "optional-json",
    successStatus: 201,
    maxRequestBytes: TEXT_HTTP_MAX_BYTES,
  }),
  operation("drafts.versions", "GET", "/api/v1/drafts/:draftId/versions", { maxResponseBytes: TEXT_HTTP_MAX_BYTES * 20 }),
];

export interface NativeBridgeMatch {
  readonly operation: NativeBridgeOperation;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
}

const identifier = new RegExp(NATIVE_BRIDGE_IDENTIFIER_PATTERN, "u");

export function isNativeBridgeIdentifier(value: string): boolean {
  return identifier.test(value);
}

function decodeParam(segment: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }
  return isNativeBridgeIdentifier(decoded) && encodeURIComponent(decoded) === segment ? decoded : null;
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
    const decoded = decodeParam(segment);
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
    const allowed = operation.query[key];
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
