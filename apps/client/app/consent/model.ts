import {
  CONSENT_DOCUMENT_KINDS,
  CONSENT_DOCUMENTS,
  CURRENT_CONSENT_VERSIONS,
  currentTermsPrivacyConsents,
  isConsentListResponse,
  isConsentRecord,
  isPublicApiError,
  type ConsentDocument,
  type ConsentRecord,
} from "@minori/contracts";
import { readBoundedJson } from "../bounded-json.js";

export type ConsentRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ConsentListResult =
  | Readonly<{ kind: "ready"; consents: readonly ConsentRecord[] }>
  | Readonly<{ kind: "signed_out" }>
  | Readonly<{ kind: "unavailable" }>;

export type ConsentMutationResult = "recorded" | "signed_out" | "stale" | "failed";

export type WithdrawResult = "signed_out" | "withdrawn" | "failed";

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

function mutationInit(body: string): RequestInit {
  return {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body,
  };
}

async function isStaleVersionRejection(response: Response): Promise<boolean> {
  if (response.status !== 409) return false;
  const body: unknown = await readBoundedJson(response, CONSENT_RECORD_RESPONSE_LIMITS).catch(() => null);
  return isPublicApiError(body) && body.code === "CONSENT_VERSION_OUTDATED";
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
      mutationInit(JSON.stringify({
        purpose: "terms_privacy",
        resource_scope: kind,
        consent_version: CURRENT_CONSENT_VERSIONS[kind],
      })),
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
    mutationInit("{}"),
  );
  if (response.status === 401) return "signed_out";
  if (!response.ok) return "failed";
  const body = await readBoundedJson(response, CONSENT_RECORD_RESPONSE_LIMITS);
  return isConsentRecord(body) && body.withdrawn_at !== null ? "withdrawn" : "failed";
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
