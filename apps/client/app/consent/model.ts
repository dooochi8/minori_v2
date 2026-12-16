import {
  CONSENT_DOCUMENT_KINDS,
  CONSENT_DOCUMENTS,
  CURRENT_CONSENT_VERSIONS,
  currentTermsPrivacyConsents,
  EXTERNAL_AI_CONSENT_SCOPE,
  EXTERNAL_AI_CONSENT_VERSION,
  isConsentListResponse,
  isConsentRecord,
  QUALITY_IMPROVEMENT_CONSENT_VERSION,
  type ConsentDocument,
  type ConsentRecord,
} from "@minori/contracts";
import { jsonMutationInit, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";

export type ConsentRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ConsentListResult =
  | Readonly<{ kind: "ready"; consents: readonly ConsentRecord[] }>
  | Readonly<{ kind: "signed_out" }>
  | Readonly<{ kind: "unavailable" }>;

export type ConsentMutationResult = "recorded" | "signed_out" | "stale" | "failed";

export type WithdrawResult = "signed_out" | "withdrawn" | "failed";

export type QualityImprovementConsentResult =
  | Readonly<{ kind: "recorded"; consentId: string }>
  | Readonly<{ kind: "signed_out" | "terms_required" | "not_found" | "not_providable" | "stale" | "failed" }>;

export type ExternalAiConsentResult =
  | Readonly<{ kind: "recorded"; record: ConsentRecord }>
  | Readonly<{ kind: "signed_out" | "terms_required" | "stale" | "failed" }>;

export interface CurrentConsentRow {
  readonly document: ConsentDocument;
  readonly record: ConsentRecord | null;
}

export const CONSENT_WITHDRAWN_MESSAGE =
  "同意を撤回したため、ログアウトしました。アカウントとデータは残っています。再び使うときは、ログインして同意してください。";

export const CONSENT_LABEL = "利用規約とプライバシーポリシーに同意します";

export const CONSENT_LIST_RESPONSE_MAX_BYTES = 512 * 1024;
export const CONSENT_RECORD_RESPONSE_MAX_BYTES = 4 * 1024;

const CONSENT_LIST_RESPONSE_LIMITS = {
  maxBytes: CONSENT_LIST_RESPONSE_MAX_BYTES,
  tooLargeError: "CONSENT_LIST_RESPONSE_TOO_LARGE",
  missingBodyError: "CONSENT_LIST_RESPONSE_MISSING",
};

const CONSENT_RECORD_RESPONSE_LIMITS = {
  maxBytes: CONSENT_RECORD_RESPONSE_MAX_BYTES,
  tooLargeError: "CONSENT_RECORD_RESPONSE_TOO_LARGE",
  missingBodyError: "CONSENT_RECORD_RESPONSE_MISSING",
};

function rejectionCode(response: Response): Promise<string | null> {
  return readRejectionCode(response, CONSENT_RECORD_RESPONSE_LIMITS);
}

async function isStaleVersionRejection(response: Response): Promise<boolean> {
  return response.status === 409 && (await rejectionCode(response)) === "CONSENT_VERSION_OUTDATED";
}

export async function fetchConsents(
  signal: AbortSignal,
  request: ConsentRequest = fetch,
): Promise<ConsentListResult> {
  const response = await request("/api/v1/consents", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (response.status === 401) return { kind: "signed_out" };
  if (!response.ok) return { kind: "unavailable" };
  const body = await readBoundedJson(response, CONSENT_LIST_RESPONSE_LIMITS);
  return isConsentListResponse(body) ? { kind: "ready", consents: body.consents } : { kind: "unavailable" };
}

export async function agreeToCurrentDocuments(
  request: ConsentRequest = fetch,
): Promise<ConsentMutationResult> {
  for (const kind of CONSENT_DOCUMENT_KINDS) {
    const response = await request(
      "/api/v1/consents",
      jsonMutationInit({
        purpose: "terms_privacy",
        resource_scope: kind,
        consent_version: CURRENT_CONSENT_VERSIONS[kind],
      }),
    );
    if (response.status === 401) return "signed_out";
    if (await isStaleVersionRejection(response)) return "stale";
    if (response.status !== 201 || !isConsentRecord(await readBoundedJson(response, CONSENT_RECORD_RESPONSE_LIMITS))) return "failed";
  }
  return "recorded";
}

export async function withdrawConsentRecord(
  consentId: string,
  request: ConsentRequest = fetch,
): Promise<WithdrawResult> {
  const response = await request(
    `/api/v1/consents/${encodeURIComponent(consentId)}/withdraw`,
    jsonMutationInit({}),
  );
  if (response.status === 401) return "signed_out";
  if (!response.ok) return "failed";
  const body = await readBoundedJson(response, CONSENT_RECORD_RESPONSE_LIMITS);
  return isConsentRecord(body) && body.withdrawn_at !== null ? "withdrawn" : "failed";
}

export async function recordQualityImprovementConsent(
  runId: string,
  request: ConsentRequest = fetch,
): Promise<QualityImprovementConsentResult> {
  const response = await request("/api/v1/consents", jsonMutationInit({
    purpose: "quality_improvement",
    resource_scope: runId,
    consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION,
  }));
  if (response.status === 401) return { kind: "signed_out" };
  if (response.status === 404) return { kind: "not_found" };
  if (response.status === 403) return { kind: (await rejectionCode(response)) === "CONSENT_REQUIRED" ? "terms_required" : "failed" };
  if (response.status === 409) {
    const code = await rejectionCode(response);
    if (code === "CONSENT_VERSION_OUTDATED") return { kind: "stale" };
    return { kind: code === "FEEDBACK_SNAPSHOT_UNAVAILABLE" ? "not_providable" : "failed" };
  }
  if (response.status !== 201) return { kind: "failed" };
  const record = await readBoundedJson(response, CONSENT_RECORD_RESPONSE_LIMITS);
  return isConsentRecord(record) && record.purpose === "quality_improvement" && record.resource_scope === runId
    ? { kind: "recorded", consentId: record.id }
    : { kind: "failed" };
}

export async function recordExternalAiConsent(
  request: ConsentRequest = fetch,
): Promise<ExternalAiConsentResult> {
  const response = await request("/api/v1/consents", jsonMutationInit({
    purpose: "external_ai",
    resource_scope: EXTERNAL_AI_CONSENT_SCOPE,
    consent_version: EXTERNAL_AI_CONSENT_VERSION,
  }));
  if (response.status === 401) return { kind: "signed_out" };
  if (response.status === 403) return { kind: (await rejectionCode(response)) === "CONSENT_REQUIRED" ? "terms_required" : "failed" };
  if (await isStaleVersionRejection(response)) return { kind: "stale" };
  if (response.status !== 201) return { kind: "failed" };
  const record = await readBoundedJson(response, CONSENT_RECORD_RESPONSE_LIMITS);
  return isConsentRecord(record) && record.purpose === "external_ai" && record.withdrawn_at === null
    ? { kind: "recorded", record }
    : { kind: "failed" };
}

export function activeQualityImprovementConsent(consents: readonly ConsentRecord[], runId: string): ConsentRecord | null {
  return consents.find((record) =>
    record.purpose === "quality_improvement" && record.resource_scope === runId && record.withdrawn_at === null) ?? null;
}

export function currentConsentRows(consents: readonly ConsentRecord[]): readonly CurrentConsentRow[] {
  const current = currentTermsPrivacyConsents(consents);
  return CONSENT_DOCUMENT_KINDS.map((kind) => ({ document: CONSENT_DOCUMENTS[kind], record: current[kind] }));
}

export function formatConsentDate(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
