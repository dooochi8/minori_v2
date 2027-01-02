import { ROLE_LABELS } from "./labels.js";
import { isCore6FeatureId } from "./feature-manifest.js";
import type { Core6FeatureId } from "./features.js";
import { hasExactKeys, isDistinctList, isOneOf, isRecord } from "./record.js";
import { isApiIdentifier, isUnknownId, isUtcTimestamp, readKnownIds } from "./wire.js";

export const AI_KEY_PROVIDERS = ["anthropic", "google"] as const;
export type AiKeyProvider = (typeof AI_KEY_PROVIDERS)[number];

export const FEATURE_AI_KEY_PROVIDERS = {
  mail: "anthropic",
  seisaku: "anthropic",
  youroku: "anthropic",
  geki: "anthropic",
  otayori: "anthropic",
  denwa: "anthropic",
  hiyari: "anthropic",
  asobi: "anthropic",
  hattatsu: "anthropic",
  ehon: "anthropic",
  kotoba: "anthropic",
  nurie: "google",
  illust: "google",
  unlimited: null,
} as const satisfies Record<Core6FeatureId, AiKeyProvider | null>;

export const AI_KEY_STATUSES = ["usable", "needs_check"] as const;
export type AiKeyStatus = (typeof AI_KEY_STATUSES)[number];

export const MANAGED_AI_KEY_STATUSES = ["unregistered", ...AI_KEY_STATUSES] as const;
export type ManagedAiKeyStatus = (typeof MANAGED_AI_KEY_STATUSES)[number];
export type ShownAiKeyStatus = ManagedAiKeyStatus | "unknown";

export const AI_KEY_FAILURE_KINDS = ["key_rejected", "permission_denied", "model_unavailable", "billing_blocked"] as const;
export type AiKeyFailureKind = (typeof AI_KEY_FAILURE_KINDS)[number];
export type ShownAiKeyFailureKind = AiKeyFailureKind | "unknown";

export const ORGANIZATION_AI_KEY_UNAVAILABLE_CODE = "ORGANIZATION_AI_KEY_UNAVAILABLE";
export const ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE = `この園では、いまこのAI Appを使えません。${ROLE_LABELS.owner}がAIの設定を確かめると使えるようになります。`;

export const AI_KEY_MAX_LENGTH = 512;
export const AI_KEY_PASSWORD_MAX_LENGTH = 128;

export interface AiKeyFailure<Kind extends ShownAiKeyFailureKind = AiKeyFailureKind> {
  readonly kind: Kind;
  readonly at: string;
}

export interface UnregisteredAiKey {
  readonly provider: AiKeyProvider;
  readonly status: "unregistered";
}

export interface RegisteredAiKey<Kind extends ShownAiKeyFailureKind = AiKeyFailureKind> {
  readonly provider: AiKeyProvider;
  readonly status: AiKeyStatus;
  readonly credential_id: string;
  readonly registered_at: string;
  readonly registered_by_name: string | null;
  readonly confirmed_at: string;
  readonly paid_key_confirmed_at: string | null;
  readonly last_failure: AiKeyFailure<Kind> | null;
}

export type ManagedAiKey = UnregisteredAiKey | RegisteredAiKey;

export interface UnknownStatusAiKey {
  readonly provider: AiKeyProvider;
  readonly status: "unknown";
}

export type ShownRegisteredAiKey = RegisteredAiKey<ShownAiKeyFailureKind>;
export type ReadableAiKey = UnregisteredAiKey | ShownRegisteredAiKey;
export type ShownAiKey = ReadableAiKey | UnknownStatusAiKey;

export interface ManagedAiKeySettings<Key extends ShownAiKey = ManagedAiKey> {
  readonly organization_id: string;
  readonly view: "manager";
  readonly can_change: boolean;
  readonly registration_open: boolean;
  readonly providers: readonly Key[];
}

export interface AiKeyAvailability {
  readonly provider: AiKeyProvider;
  readonly usable: boolean;
}

export interface MemberAiKeySettings {
  readonly organization_id: string;
  readonly view: "member";
  readonly providers: readonly AiKeyAvailability[];
}

export type AiKeySettings = ManagedAiKeySettings | MemberAiKeySettings;
export type ShownAiKeySettings = ManagedAiKeySettings<ShownAiKey>;

export interface OrganizationAiKeyAttention {
  readonly blockedFeatureIds: readonly Core6FeatureId[];
  readonly failingProviders: readonly AiKeyProvider[];
}

export type AiKeyErrorCode =
  | "INVALID_REQUEST"
  | "AI_KEY_FORMAT_INVALID"
  | "AI_KEY_PAID_CONFIRMATION_REQUIRED"
  | "UNTRUSTED_ORIGIN"
  | "VERIFIED_SESSION_REQUIRED"
  | "REAUTHENTICATION_FAILED"
  | "AI_KEY_OWNER_REQUIRED"
  | "AI_KEY_PROVIDER_NOT_FOUND"
  | "ORGANIZATION_NOT_FOUND"
  | "AI_KEY_CHANGED"
  | "AI_KEY_REJECTED"
  | "REAUTHENTICATION_LIMITED"
  | "AI_KEY_CONFIRMATION_LIMITED"
  | "AI_KEY_UNCONFIRMED"
  | "REAUTHENTICATION_UNAVAILABLE"
  | "AI_KEY_REGISTRATION_CLOSED"
  | "AI_KEY_UNAVAILABLE";

export function isAiKeyProvider(value: unknown): value is AiKeyProvider {
  return isOneOf(AI_KEY_PROVIDERS, value);
}

export function isManagedAiKeyStatus(value: unknown): value is ManagedAiKeyStatus {
  return isOneOf(MANAGED_AI_KEY_STATUSES, value);
}

export function isShownAiKeyStatus(value: unknown): value is ShownAiKeyStatus {
  return value === "unknown" || isManagedAiKeyStatus(value);
}

function isAiKeyFailureKind(value: unknown): value is AiKeyFailureKind {
  return isOneOf(AI_KEY_FAILURE_KINDS, value);
}

function normalizeProviderApiKey(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length <= AI_KEY_MAX_LENGTH && /^[\x21-\x7e]+$/u.test(trimmed) ? trimmed : null;
}

export interface AiKeyRegistrationRequest {
  readonly password: string;
  readonly api_key: string;
  readonly expected_credential_id: string | null;
  readonly paid_key_confirmed?: true;
}

export interface AiKeyRecheckRequest {
  readonly expected_credential_id: string;
}

export interface AiKeyDeletionRequest {
  readonly password: string;
  readonly expected_credential_id: string;
}

export type AiKeyRegistrationDecoding =
  | Readonly<{ ok: true; request: AiKeyRegistrationRequest }>
  | Readonly<{ ok: false; code: "INVALID_REQUEST" | "AI_KEY_FORMAT_INVALID" | "AI_KEY_PAID_CONFIRMATION_REQUIRED" }>;

function isPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= AI_KEY_PASSWORD_MAX_LENGTH;
}

export function decodeAiKeyRegistration(provider: AiKeyProvider, value: unknown): AiKeyRegistrationDecoding {
  if (!isRecord(value)) return { ok: false, code: "INVALID_REQUEST" };
  const { paid_key_confirmed: paid = false, ...registration } = value;
  const { password, api_key: apiKey, expected_credential_id: expected } = registration;
  if (
    !hasExactKeys(registration, ["password", "api_key", "expected_credential_id"]) || !isPassword(password) || typeof apiKey !== "string" ||
    !(expected === null || isApiIdentifier(expected)) || typeof paid !== "boolean" || (provider === "anthropic" && Object.hasOwn(value, "paid_key_confirmed"))
  ) return { ok: false, code: "INVALID_REQUEST" };
  const normalized = normalizeProviderApiKey(apiKey);
  if (normalized === null) return { ok: false, code: "AI_KEY_FORMAT_INVALID" };
  const request = { password, api_key: normalized, expected_credential_id: expected };
  if (provider === "anthropic") return { ok: true, request };
  return paid ? { ok: true, request: { ...request, paid_key_confirmed: true } } : { ok: false, code: "AI_KEY_PAID_CONFIRMATION_REQUIRED" };
}

export function decodeAiKeyRecheck(value: unknown): AiKeyRecheckRequest | null {
  if (!isRecord(value) || !hasExactKeys(value, ["expected_credential_id"])) return null;
  const { expected_credential_id: expected } = value;
  return isApiIdentifier(expected) ? { expected_credential_id: expected } : null;
}

export function decodeAiKeyDeletion(value: unknown): AiKeyDeletionRequest | null {
  if (!isRecord(value) || !hasExactKeys(value, ["password", "expected_credential_id"])) return null;
  const { password, expected_credential_id: expected } = value;
  return isPassword(password) && isApiIdentifier(expected) ? { password, expected_credential_id: expected } : null;
}

function decodeFailure(value: unknown): AiKeyFailure<ShownAiKeyFailureKind> | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, ["kind", "at"])) return undefined;
  const { kind, at } = value;
  if (!isUtcTimestamp(at)) return undefined;
  if (isAiKeyFailureKind(kind)) return { kind, at };
  return isApiIdentifier(kind) ? { kind: "unknown", at } : undefined;
}

function decodePaidConfirmation(provider: AiKeyProvider, value: unknown): string | null | undefined {
  if (provider === "anthropic") return value === null ? null : undefined;
  return isUtcTimestamp(value) ? value : undefined;
}

const REGISTERED_KEYS = [
  "provider", "status", "credential_id", "registered_at", "registered_by_name", "confirmed_at", "paid_key_confirmed_at", "last_failure",
] as const;

export function decodeManagedAiKey(value: unknown): ReadableAiKey | null {
  if (!isRecord(value) || !isAiKeyProvider(value.provider)) return null;
  const { provider, status } = value;
  if (status === "unregistered") return hasExactKeys(value, ["provider", "status"]) ? { provider, status } : null;
  if (!isOneOf(AI_KEY_STATUSES, status) || !hasExactKeys(value, REGISTERED_KEYS)) return null;
  const {
    credential_id: credentialId, registered_at: registeredAt, registered_by_name: registeredBy,
    confirmed_at: confirmedAt, paid_key_confirmed_at: paidAt,
  } = value;
  const lastFailure = decodeFailure(value.last_failure);
  const paidConfirmation = decodePaidConfirmation(provider, paidAt);
  if (
    !isApiIdentifier(credentialId) || !isUtcTimestamp(registeredAt) || !isUtcTimestamp(confirmedAt) ||
    !(registeredBy === null || typeof registeredBy === "string") ||
    paidConfirmation === undefined || lastFailure === undefined
  ) return null;
  return {
    provider, status, credential_id: credentialId, registered_at: registeredAt, registered_by_name: registeredBy,
    confirmed_at: confirmedAt, paid_key_confirmed_at: paidConfirmation, last_failure: lastFailure,
  };
}

function decodeShownAiKey(value: unknown): ShownAiKey | null {
  if (!isRecord(value) || !isAiKeyProvider(value.provider) || !isUnknownId(value.status, isManagedAiKeyStatus)) return decodeManagedAiKey(value);
  return { provider: value.provider, status: "unknown" };
}

function decodeAvailability(value: unknown): AiKeyAvailability | null {
  if (!isRecord(value) || !hasExactKeys(value, ["provider", "usable"])) return null;
  const { provider, usable } = value;
  return isAiKeyProvider(provider) && typeof usable === "boolean" ? { provider, usable } : null;
}

function decodeProviders<T extends { readonly provider: AiKeyProvider }>(value: unknown, decode: (entry: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value) || !value.every(isRecord) || !isDistinctList(value.map((entry) => entry.provider), isApiIdentifier)) return null;
  const decoded = value.filter((entry) => isAiKeyProvider(entry.provider)).map(decode).filter((entry) => entry !== null);
  return AI_KEY_PROVIDERS.every((provider, index) => decoded[index]?.provider === provider) ? decoded : null;
}

export function decodeAiKeySettings(value: unknown): ShownAiKeySettings | MemberAiKeySettings | null {
  if (!isRecord(value) || !isApiIdentifier(value.organization_id)) return null;
  const { organization_id: organizationId } = value;
  if (value.view === "member") {
    const providers = decodeProviders(value.providers, decodeAvailability);
    return hasExactKeys(value, ["organization_id", "view", "providers"]) && providers !== null
      ? { organization_id: organizationId, view: "member", providers }
      : null;
  }
  const { can_change: canChange, registration_open: registrationOpen } = value;
  const providers = decodeProviders(value.providers, decodeShownAiKey);
  if (
    value.view !== "manager" || !hasExactKeys(value, ["organization_id", "view", "can_change", "registration_open", "providers"]) ||
    typeof canChange !== "boolean" || typeof registrationOpen !== "boolean" || providers === null
  ) return null;
  return { organization_id: organizationId, view: "manager", can_change: canChange, registration_open: registrationOpen, providers };
}

export function decodeOrganizationAiKeyAttention(value: unknown): OrganizationAiKeyAttention | null {
  if (!isRecord(value)) return null;
  const blockedFeatureIds = readKnownIds(value.blockedFeatureIds, isCore6FeatureId);
  const failingProviders = readKnownIds(value.failingProviders, isAiKeyProvider);
  return blockedFeatureIds !== null && failingProviders !== null ? { blockedFeatureIds, failingProviders } : null;
}
