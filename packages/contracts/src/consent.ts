export const CONSENT_PURPOSES = [
  "terms_privacy",
  "child_photo",
  "recording",
  "quality_improvement",
  "support_view",
] as const;

export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export type ConsentDocumentKind = "terms" | "privacy";

export interface ConsentDocument {
  readonly kind: ConsentDocumentKind;
  readonly title: string;
  readonly version: string;
  readonly path: string;
}

export type ConsentVersions = Readonly<Record<ConsentDocumentKind, string>>;

export const CURRENT_CONSENT_VERSIONS: ConsentVersions = {
  terms: "2026-12-02",
  privacy: "2026-12-02",
};

export const CONSENT_DOCUMENTS: readonly ConsentDocument[] = [
  { kind: "terms", title: "利用規約", version: CURRENT_CONSENT_VERSIONS.terms, path: "/legal/terms" },
  { kind: "privacy", title: "プライバシーポリシー", version: CURRENT_CONSENT_VERSIONS.privacy, path: "/legal/privacy" },
];

export function isConsentDocumentKind(value: unknown): value is ConsentDocumentKind {
  return value === "terms" || value === "privacy";
}

export interface ConsentRecord {
  id: string;
  purpose: ConsentPurpose;
  actor_user_id: string;
  resource_scope: string;
  consent_version: string;
  recorded_at: string;
  withdrawn_at: string | null;
}

export interface ConsentListResponse {
  consents: ConsentRecord[];
}

export interface TermsPrivacyConsentInput {
  purpose: "terms_privacy";
  resource_scope: ConsentDocumentKind;
  consent_version: string;
}

export const CONSENT_REQUIRED_CODE = "CONSENT_REQUIRED";

export type TermsPrivacyConsentValidation =
  | { ok: true; value: TermsPrivacyConsentInput }
  | { ok: false; reason: "invalid" | "unsupported_purpose" | "stale_version" };

export function validateTermsPrivacyConsentInput(
  input: unknown,
  versions: ConsentVersions = CURRENT_CONSENT_VERSIONS,
): TermsPrivacyConsentValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, reason: "invalid" };
  }
  const keys = Object.keys(input);
  const candidate = input as Record<string, unknown>;
  if (
    keys.length !== 3 ||
    !keys.every((key) => key === "purpose" || key === "resource_scope" || key === "consent_version") ||
    typeof candidate.purpose !== "string" ||
    !(CONSENT_PURPOSES as readonly string[]).includes(candidate.purpose) ||
    typeof candidate.resource_scope !== "string" ||
    typeof candidate.consent_version !== "string"
  ) {
    return { ok: false, reason: "invalid" };
  }
  if (candidate.purpose !== "terms_privacy") return { ok: false, reason: "unsupported_purpose" };
  if (!isConsentDocumentKind(candidate.resource_scope)) return { ok: false, reason: "invalid" };
  if (candidate.consent_version !== versions[candidate.resource_scope]) {
    return { ok: false, reason: "stale_version" };
  }
  return {
    ok: true,
    value: {
      purpose: "terms_privacy",
      resource_scope: candidate.resource_scope,
      consent_version: candidate.consent_version,
    },
  };
}

export function isConsentRecord(value: unknown): value is ConsentRecord {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<Record<keyof ConsentRecord, unknown>>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.purpose === "string" &&
    (CONSENT_PURPOSES as readonly string[]).includes(candidate.purpose) &&
    typeof candidate.actor_user_id === "string" &&
    typeof candidate.resource_scope === "string" &&
    typeof candidate.consent_version === "string" &&
    typeof candidate.recorded_at === "string" &&
    (candidate.withdrawn_at === null || typeof candidate.withdrawn_at === "string")
  );
}

export function isConsentListResponse(value: unknown): value is ConsentListResponse {
  if (typeof value !== "object" || value === null) return false;
  const consents = (value as { consents?: unknown }).consents;
  return Array.isArray(consents) && consents.every(isConsentRecord);
}

export function hasCurrentTermsPrivacyConsent(
  records: readonly ConsentRecord[],
  versions: ConsentVersions = CURRENT_CONSENT_VERSIONS,
): boolean {
  return CONSENT_DOCUMENTS.every((document) =>
    records.some((record) =>
      record.purpose === "terms_privacy" &&
      record.resource_scope === document.kind &&
      record.consent_version === versions[document.kind] &&
      record.withdrawn_at === null
    )
  );
}
