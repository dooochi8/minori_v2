import { PROVIDER_FAMILIES, type ProviderFamily } from "./feature-manifest.js";
import { isRecord } from "./record.js";
import { isRunIdentifier } from "./run-history.js";

export const CONSENT_PURPOSES = [
  "terms_privacy",
  "child_photo",
  "recording",
  "quality_improvement",
  "support_view",
  "external_ai",
] as const;

export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const QUALITY_IMPROVEMENT_CONSENT_VERSION = "2026-12-16";

const EXTERNAL_AI_RECIPIENT_BY_PROVIDER: Readonly<Record<ProviderFamily, { readonly id: string; readonly name: string }>> = {
  gemini: { id: "google", name: "Google" },
  claude: { id: "anthropic", name: "Anthropic" },
};

export const EXTERNAL_AI_RECIPIENTS = PROVIDER_FAMILIES.map((family) => EXTERNAL_AI_RECIPIENT_BY_PROVIDER[family]);

export const EXTERNAL_AI_CONSENT_SCOPE = "ai_providers";

const EXTERNAL_AI_EXPLANATION_REVISION = "2026-12-16";

export const EXTERNAL_AI_CONSENT_VERSION =
  `${EXTERNAL_AI_EXPLANATION_REVISION}.${EXTERNAL_AI_RECIPIENTS.map((recipient) => recipient.id).join("+")}`;

const EXTERNAL_AI_RECIPIENT_LABEL =
  `外部のAI事業者（${EXTERNAL_AI_RECIPIENTS.map((recipient) => recipient.name).join("・")}）`;

export const EXTERNAL_AI_EXPLANATION =
  `AIで結果をつくるため、入力した内容を${EXTERNAL_AI_RECIPIENT_LABEL}へ送ります。送るのは結果づくりに必要な入力だけです。`;

export const EXTERNAL_AI_CONSENT_REQUIRED_CODE = "EXTERNAL_AI_CONSENT_REQUIRED";

export const EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE = "外部のAI事業者へ入力を送る許可が必要です。";

const CONSENT_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/u;

export function isConsentIdentifier(value: unknown): value is string {
  return typeof value === "string" && CONSENT_ID_PATTERN.test(value);
}

export const CONSENT_DOCUMENT_KINDS = ["terms", "privacy"] as const;

export type ConsentDocumentKind = (typeof CONSENT_DOCUMENT_KINDS)[number];

export interface ConsentDocument {
  readonly kind: ConsentDocumentKind;
  readonly title: string;
  readonly version: string;
  readonly path: string;
}

export type ConsentVersions = Readonly<Record<ConsentDocumentKind, string>>;

export const CONSENT_DOCUMENTS: Readonly<Record<ConsentDocumentKind, ConsentDocument>> = {
  terms: { kind: "terms", title: "利用規約", version: "2026-12-02", path: "/legal/terms" },
  privacy: { kind: "privacy", title: "プライバシーポリシー", version: "2026-12-02", path: "/legal/privacy" },
};

export const CURRENT_CONSENT_VERSIONS: ConsentVersions = {
  terms: CONSENT_DOCUMENTS.terms.version,
  privacy: CONSENT_DOCUMENTS.privacy.version,
};

export function isConsentDocumentKind(value: unknown): value is ConsentDocumentKind {
  return CONSENT_DOCUMENT_KINDS.some((kind) => kind === value);
}

export function isConsentPurpose(value: unknown): value is ConsentPurpose {
  return CONSENT_PURPOSES.some((purpose) => purpose === value);
}

export function isCurrentConsentVersions(value: unknown): value is ConsentVersions {
  return isRecord(value) && CONSENT_DOCUMENT_KINDS.every((kind) => value[kind] === CURRENT_CONSENT_VERSIONS[kind]);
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

export interface QualityImprovementConsentInput {
  purpose: "quality_improvement";
  resource_scope: string;
  consent_version: typeof QUALITY_IMPROVEMENT_CONSENT_VERSION;
}

export interface ExternalAiConsentInput {
  purpose: "external_ai";
  resource_scope: typeof EXTERNAL_AI_CONSENT_SCOPE;
  consent_version: typeof EXTERNAL_AI_CONSENT_VERSION;
}

export type ConsentInput = TermsPrivacyConsentInput | QualityImprovementConsentInput | ExternalAiConsentInput;

export const CONSENT_REQUIRED_CODE = "CONSENT_REQUIRED";

export type ConsentInputValidation =
  | { ok: true; value: ConsentInput }
  | { ok: false; reason: "invalid" | "unsupported_purpose" | "stale_version" };

export function validateConsentInput(
  input: unknown,
  versions: ConsentVersions = CURRENT_CONSENT_VERSIONS,
): ConsentInputValidation {
  if (!isRecord(input)) return { ok: false, reason: "invalid" };
  const keys = Object.keys(input);
  const candidate = input;
  if (
    keys.length !== 3 ||
    !keys.every((key) => key === "purpose" || key === "resource_scope" || key === "consent_version") ||
    !isConsentPurpose(candidate.purpose) ||
    typeof candidate.resource_scope !== "string" ||
    typeof candidate.consent_version !== "string"
  ) {
    return { ok: false, reason: "invalid" };
  }
  if (candidate.purpose === "quality_improvement") {
    if (!isRunIdentifier(candidate.resource_scope)) return { ok: false, reason: "invalid" };
    if (candidate.consent_version !== QUALITY_IMPROVEMENT_CONSENT_VERSION) return { ok: false, reason: "stale_version" };
    return {
      ok: true,
      value: {
        purpose: "quality_improvement",
        resource_scope: candidate.resource_scope,
        consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION,
      },
    };
  }
  if (candidate.purpose === "external_ai") {
    if (candidate.resource_scope !== EXTERNAL_AI_CONSENT_SCOPE) return { ok: false, reason: "invalid" };
    if (candidate.consent_version !== EXTERNAL_AI_CONSENT_VERSION) return { ok: false, reason: "stale_version" };
    return {
      ok: true,
      value: { purpose: "external_ai", resource_scope: EXTERNAL_AI_CONSENT_SCOPE, consent_version: EXTERNAL_AI_CONSENT_VERSION },
    };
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
  if (!isRecord(value)) return false;
  const candidate = value;
  return (
    typeof candidate.id === "string" &&
    isConsentPurpose(candidate.purpose) &&
    typeof candidate.actor_user_id === "string" &&
    typeof candidate.resource_scope === "string" &&
    typeof candidate.consent_version === "string" &&
    typeof candidate.recorded_at === "string" &&
    (candidate.withdrawn_at === null || typeof candidate.withdrawn_at === "string")
  );
}

export function parseConsentListResponse(value: unknown): ConsentListResponse | null {
  if (!isRecord(value) || !Array.isArray(value.consents)) return null;
  const known: ConsentRecord[] = [];
  for (const item of value.consents) {
    if (isConsentRecord(item)) known.push(item);
    else if (!isRecord(item) || isConsentPurpose(item.purpose) || typeof item.purpose !== "string") return null;
  }
  return { consents: known };
}

export type CurrentTermsPrivacyConsents = Readonly<Record<ConsentDocumentKind, ConsentRecord | null>>;

export function currentTermsPrivacyConsents(
  records: readonly ConsentRecord[],
  versions: ConsentVersions = CURRENT_CONSENT_VERSIONS,
): CurrentTermsPrivacyConsents {
  const find = (kind: ConsentDocumentKind) =>
    records.find((record) =>
      record.purpose === "terms_privacy" &&
      record.resource_scope === kind &&
      record.consent_version === versions[kind] &&
      record.withdrawn_at === null
    ) ?? null;
  return { terms: find("terms"), privacy: find("privacy") };
}

export function hasCurrentTermsPrivacyConsent(
  records: readonly ConsentRecord[],
  versions: ConsentVersions = CURRENT_CONSENT_VERSIONS,
): boolean {
  const current = currentTermsPrivacyConsents(records, versions);
  return CONSENT_DOCUMENT_KINDS.every((kind) => current[kind] !== null);
}

export function currentExternalAiConsent(records: readonly ConsentRecord[]): ConsentRecord | null {
  return records.find((record) =>
    record.purpose === "external_ai" &&
    record.resource_scope === EXTERNAL_AI_CONSENT_SCOPE &&
    record.consent_version === EXTERNAL_AI_CONSENT_VERSION &&
    record.withdrawn_at === null
  ) ?? null;
}
