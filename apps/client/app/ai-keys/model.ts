import {
  decodeAiKeySettings,
  decodeManagedAiKey,
  type AiKeyDeletionRequest,
  type AiKeyErrorCode,
  type AiKeyProvider,
  type AiKeyRecheckRequest,
  type AiKeyRegistrationRequest,
  type ManagedAiKey,
  type ManagedAiKeySettings,
} from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { AI_KEY_FAILURE_MESSAGES, type AiKeyFailureReason } from "./copy.js";
import { apiFetch } from "../platform/api-fetch.js";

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
  "REAUTHENTICATION_UNAVAILABLE", "AI_KEY_CONFIRMATION_LIMITED", "AI_KEY_UNCONFIRMED", "AI_KEY_UNAVAILABLE",
]);

export type AiKeyField = "key" | "paid" | "password";

export function aiKeyFailureNeedsReload(reason: AiKeyFailureReason): boolean {
  return RELOADING_REASONS.has(reason);
}

export function aiKeyFailureKeepsEnteredKey(reason: AiKeyFailureReason): boolean {
  return KEEPING_KEY_REASONS.has(reason);
}

export function aiKeyFailureField(reason: AiKeyFailureReason): AiKeyField {
  if (reason === "AI_KEY_PAID_CONFIRMATION_REQUIRED") return "paid";
  return aiKeyFailureKeepsEnteredKey(reason) ? "password" : "key";
}

function isAiKeyFailureReason(code: string): code is AiKeyFailureReason {
  return Object.hasOwn(AI_KEY_FAILURE_MESSAGES, code);
}

function keysPath(organizationId: string, suffix = ""): string {
  return `/api/v1/organizations/${encodeURIComponent(organizationId)}/ai-keys${suffix}`;
}

function endsSession(code: string | null): boolean {
  return code === SESSION_REQUIRED_CODE || isConsentRequiredCode(code);
}

async function readBody(response: Response): Promise<unknown> {
  return readBoundedJson(response, LIMITS).catch(() => null);
}

export async function fetchAiKeySettings(organizationId: string, signal: AbortSignal, request: AiKeyRequest = apiFetch): Promise<AiKeySettingsResult> {
  const response = await request(keysPath(organizationId), { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) return endsSession(await readRejectionCode(response, LIMITS)) ? SESSION_CHANGED : { kind: "unavailable" };
  const settings = decodeAiKeySettings(await readBody(response));
  return settings?.view === "manager" && settings.organization_id === organizationId ? { kind: "ready", settings } : { kind: "unavailable" };
}

async function change(request: AiKeyRequest, provider: AiKeyProvider, path: string, method: "PUT" | "POST", body: object): Promise<AiKeyChangeResult> {
  const response = await request(path, {
    method, credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }).catch(() => null);
  if (response === null) return { kind: "failed", reason: "OUTCOME_UNKNOWN" };
  if (response.ok) {
    const key = decodeManagedAiKey(await readBody(response));
    return key?.provider === provider ? { kind: "changed", key } : { kind: "failed", reason: "OUTCOME_UNKNOWN" };
  }
  const code = await readRejectionCode(response, LIMITS);
  if (endsSession(code)) return SESSION_CHANGED;
  return { kind: "failed", reason: code !== null && isAiKeyFailureReason(code) ? code : "OUTCOME_UNKNOWN" };
}

export function registerAiKey(organizationId: string, provider: AiKeyProvider, registration: AiKeyRegistrationRequest, request: AiKeyRequest = apiFetch): Promise<AiKeyChangeResult> {
  return change(request, provider, keysPath(organizationId, `/${provider}`), "PUT", registration);
}

export function recheckAiKey(organizationId: string, provider: AiKeyProvider, recheck: AiKeyRecheckRequest, request: AiKeyRequest = apiFetch): Promise<AiKeyChangeResult> {
  return change(request, provider, keysPath(organizationId, `/${provider}/recheck`), "POST", recheck);
}

export function deleteAiKey(organizationId: string, provider: AiKeyProvider, deletion: AiKeyDeletionRequest, request: AiKeyRequest = apiFetch): Promise<AiKeyChangeResult> {
  return change(request, provider, keysPath(organizationId, `/${provider}/deletion`), "POST", deletion);
}
