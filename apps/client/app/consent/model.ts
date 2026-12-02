import {
  CONSENT_DOCUMENTS,
  CURRENT_CONSENT_VERSIONS,
  isConsentListResponse,
  isConsentRecord,
  type ConsentDocument,
  type ConsentRecord,
} from "@minori/contracts";

export type ConsentRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ConsentListResult =
  | Readonly<{ kind: "ready"; consents: readonly ConsentRecord[] }>
  | Readonly<{ kind: "signed_out" }>
  | Readonly<{ kind: "unavailable" }>;

export type ConsentMutationResult = "recorded" | "signed_out" | "failed";

export type WithdrawResult = "signed_out" | "withdrawn" | "failed";

export interface CurrentConsentRow {
  readonly document: ConsentDocument;
  readonly record: ConsentRecord | null;
}

export const CONSENT_WITHDRAWN_MESSAGE =
  "同意を撤回したため、ログアウトしました。アカウントとデータは残っています。再び使うときは、ログインして同意してください。";

function mutationInit(body: string): RequestInit {
  return {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body,
  };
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
  const body: unknown = await response.json();
  return isConsentListResponse(body) ? { kind: "ready", consents: body.consents } : { kind: "unavailable" };
}

export async function agreeToCurrentDocuments(
  request: ConsentRequest = fetch,
): Promise<ConsentMutationResult> {
  for (const document of CONSENT_DOCUMENTS) {
    const response = await request(
      "/api/v1/consents",
      mutationInit(JSON.stringify({
        purpose: "terms_privacy",
        resource_scope: document.kind,
        consent_version: CURRENT_CONSENT_VERSIONS[document.kind],
      })),
    );
    if (response.status === 401) return "signed_out";
    if (response.status !== 201 || !isConsentRecord(await response.json())) return "failed";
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
  const body: unknown = await response.json();
  return isConsentRecord(body) && body.withdrawn_at !== null ? "withdrawn" : "failed";
}

export function currentConsentRows(consents: readonly ConsentRecord[]): readonly CurrentConsentRow[] {
  return CONSENT_DOCUMENTS.map((document) => ({
    document,
    record: consents.find((record) =>
      record.purpose === "terms_privacy" &&
      record.resource_scope === document.kind &&
      record.consent_version === document.version &&
      record.withdrawn_at === null
    ) ?? null,
  }));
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
