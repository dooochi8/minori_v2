import {
  CONSENT_REQUIRED_CODE,
  decodeAiKeySettings,
  decodeManagedAiKey,
  isPublicApiError,
  type AiKeyDeletionRequest,
  type AiKeyErrorCode,
  type AiKeyProvider,
  type AiKeyRecheckRequest,
  type AiKeyRegistrationRequest,
  type ManagedAiKey,
  type ManagedAiKeySettings,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { AI_KEY_FAILURE_MESSAGES, type AiKeyFailureReason } from "./copy.js";

export type AiKeyRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type AiKeySettingsResult =
  | Readonly<{ kind: "ready"; settings: ManagedAiKeySettings }>
  | Readonly<{ kind: "session_changed" }>
  | Readonly<{ kind: "unavailable" }>;

export type AiKeyChangeResult =
  | Readonly<{ kind: "changed"; key: ManagedAiKey }>
  | Readonly<{ kind: "session_changed" }>
  | Readonly<{ kind: "failed"; reason: AiKeyFailureReason }>;

const LIMITS = { maxBytes: 8_192, tooLargeError: "AI_KEYS_RESPONSE_TOO_LARGE", missingBodyError: "AI_KEYS_RESPONSE_MISSING" };
const SESSION_CHANGED = { kind: "session_changed" } as const;
const SESSION_REQUIRED_CODE: AiKeyErrorCode = "VERIFIED_SESSION_REQUIRED";
const RELOADING_REASONS: ReadonlySet<AiKeyFailureReason> = new Set([
  "AI_KEY_CHANGED", "AI_KEY_OWNER_REQUIRED", "AI_KEY_REGISTRATION_CLOSED", "ORGANIZATION_NOT_FOUND", "OUTCOME_UNKNOWN",
]);
const KEEPING_KEY_REASONS: ReadonlySet<AiKeyFailureReason> = new Set([
  "AI_KEY_PAID_CONFIRMATION_REQUIRED", "INVALID_REQUEST", "REAUTHENTICATION_FAILED", "REAUTHENTICATION_LIMITED",
  "REAUTHENTICATION_UNAVAILABLE", "AI_KEY_CONFIRMATION_LIMITED", "AI_KEY_UNCONFIRMED",
]);

export function aiKeyFailureNeedsReload(reason: AiKeyFailureReason): boolean {
  return RELOADING_REASONS.has(reason);
}

export function aiKeyFailureKeepsEnteredKey(reason: AiKeyFailureReason): boolean {
  return KEEPING_KEY_REASONS.has(reason);
}

function isAiKeyFailureReason(code: string): code is AiKeyFailureReason {
  return Object.hasOwn(AI_KEY_FAILURE_MESSAGES, code);
}

function keysPath(organizationId: string, suffix = ""): string {
  return `/api/v1/organizations/${encodeURIComponent(organizationId)}/ai-keys${suffix}`;
}

function endsSession(code: string | null): boolean {
  return code === SESSION_REQUIRED_CODE || code === CONSENT_REQUIRED_CODE;
}

async function readBody(response: Response): Promise<unknown> {
  return readBoundedJson(response, LIMITS).catch(() => null);
}

export async function fetchAiKeySettings(organizationId: string, signal: AbortSignal, request: AiKeyRequest = fetch): Promise<AiKeySettingsResult> {
  const response = await request(keysPath(organizationId), { credentials: "same-origin", cache: "no-store", signal });
  const body = await readBody(response);
  if (!response.ok) return endsSession(isPublicApiError(body) ? body.code : null) ? SESSION_CHANGED : { kind: "unavailable" };
  const settings = decodeAiKeySettings(body);
  return settings?.view === "manager" && settings.organization_id === organizationId ? { kind: "ready", settings } : { kind: "unavailable" };
}

async function change(request: AiKeyRequest, provider: AiKeyProvider, path: string, method: "PUT" | "POST", body: object): Promise<AiKeyChangeResult> {
  const response = await request(path, {
    method, credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }).catch(() => null);
  if (response === null) return { kind: "failed", reason: "OUTCOME_UNKNOWN" };
  const answer = await readBody(response);
  if (response.ok) {
    const key = decodeManagedAiKey(answer);
    return key?.provider === provider ? { kind: "changed", key } : { kind: "failed", reason: "OUTCOME_UNKNOWN" };
  }
  const code = isPublicApiError(answer) ? answer.code : null;
  if (endsSession(code)) return SESSION_CHANGED;
  return { kind: "failed", reason: code !== null && isAiKeyFailureReason(code) ? code : "OUTCOME_UNKNOWN" };
}

export function registerAiKey(organizationId: string, provider: AiKeyProvider, registration: AiKeyRegistrationRequest, request: AiKeyRequest = fetch): Promise<AiKeyChangeResult> {
  return change(request, provider, keysPath(organizationId, `/${provider}`), "PUT", registration);
}

export function recheckAiKey(organizationId: string, provider: AiKeyProvider, recheck: AiKeyRecheckRequest, request: AiKeyRequest = fetch): Promise<AiKeyChangeResult> {
  return change(request, provider, keysPath(organizationId, `/${provider}/recheck`), "POST", recheck);
}

export function deleteAiKey(organizationId: string, provider: AiKeyProvider, deletion: AiKeyDeletionRequest, request: AiKeyRequest = fetch): Promise<AiKeyChangeResult> {
  return change(request, provider, keysPath(organizationId, `/${provider}/deletion`), "POST", deletion);
}
