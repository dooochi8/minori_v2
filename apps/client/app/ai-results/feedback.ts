import { FEEDBACK_RATINGS, isFeedbackResponse, isPublicApiError, type FeedbackRating } from "@minori/contracts";

import { jsonMutationInit } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import {
  activeQualityImprovementConsent,
  fetchConsents,
  recordQualityImprovementConsent,
  withdrawConsentRecord,
} from "../consent/model";
import type { AiRunRequest } from "./model";

const FEEDBACK_RESPONSE_LIMITS = {
  maxBytes: 4 * 1024,
  tooLargeError: "FEEDBACK_RESPONSE_TOO_LARGE",
  missingBodyError: "FEEDBACK_RESPONSE_BODY_MISSING",
};

export type FeedbackFailure =
  | "unauthorized"
  | "consent_required"
  | "not_found"
  | "not_rateable"
  | "snapshot_unavailable"
  | "consent_invalid"
  | "consent_outdated"
  | "withdraw_failed"
  | "unavailable";

export type FeedbackResult =
  | Readonly<{ kind: "sent"; consentId: string | null }>
  | Readonly<{ kind: FeedbackFailure }>;

export type ProvideResult =
  | Readonly<{ kind: "provided"; consentId: string }>
  | Readonly<{ kind: "consent_left"; consentId: string; failure: FeedbackFailure }>
  | Readonly<{ kind: FeedbackFailure }>;

export type ProvidedConsentLookup =
  | Readonly<{ kind: "found"; consentId: string | null }>
  | Readonly<{ kind: "unknown" }>;

export const FEEDBACK_FAILURE_MESSAGES: Readonly<Record<FeedbackFailure, string>> = {
  unauthorized: "ログインの有効期限が切れています。もう一度ログインしてからお試しください。",
  consent_required: "利用規約とプライバシーポリシーへの同意を確認できません。画面を開き直して同意してから、もう一度お試しください。",
  not_found: "このAI結果は評価できません。一覧から開き直してください。",
  not_rateable: "完了したAI結果だけを評価できます。",
  snapshot_unavailable: "この結果の本文は提供できません。保持期限を過ぎた可能性があります。",
  consent_invalid: "本文の提供への同意を確認できませんでした。もう一度お試しください。",
  consent_outdated: "提供の説明が更新されました。画面を開き直してから、もう一度お試しください。",
  withdraw_failed: "提供を取り消せませんでした。時間をおいて、もう一度お試しください。",
  unavailable: "送れませんでした。接続を確認して、もう一度お試しください。",
};

async function failureOf(response: Response): Promise<FeedbackFailure> {
  if (response.status === 401) return "unauthorized";
  if (response.status === 404) return "not_found";
  if (response.status !== 409 && response.status !== 403) return "unavailable";
  const body: unknown = await readBoundedJson(response, FEEDBACK_RESPONSE_LIMITS).catch(() => null);
  if (!isPublicApiError(body)) return "unavailable";
  if (response.status === 403) return body.code === "CONSENT_REQUIRED" ? "consent_required" : "unavailable";
  if (body.code === "FEEDBACK_RUN_NOT_RATEABLE") return "not_rateable";
  if (body.code === "FEEDBACK_SNAPSHOT_UNAVAILABLE") return "snapshot_unavailable";
  if (body.code === "FEEDBACK_CONSENT_INVALID") return "consent_invalid";
  return "unavailable";
}

export async function sendRunFeedback(
  request: AiRunRequest,
  runId: string,
  rating: FeedbackRating,
  consentId: string | null = null,
): Promise<FeedbackResult> {
  try {
    const response = await request(
      "/api/v1/feedback",
      jsonMutationInit(consentId === null ? { run_id: runId, rating } : { run_id: runId, rating, consent_id: consentId }),
    );
    if (response.status !== 201) return { kind: await failureOf(response) };
    const body = await readBoundedJson(response, FEEDBACK_RESPONSE_LIMITS);
    return isFeedbackResponse(body) && body.consent_id === consentId
      ? { kind: "sent", consentId: body.consent_id }
      : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

const CONSENT_FAILURES = {
  signed_out: "unauthorized",
  terms_required: "consent_required",
  not_found: "not_found",
  not_providable: "snapshot_unavailable",
  stale: "consent_outdated",
  failed: "unavailable",
} as const satisfies Record<string, FeedbackFailure>;

export async function provideRunResult(request: AiRunRequest, runId: string): Promise<ProvideResult> {
  try {
    const consent = await recordQualityImprovementConsent(runId, request);
    if (consent.kind !== "recorded") return { kind: CONSENT_FAILURES[consent.kind] };
    const sent = await sendRunFeedback(request, runId, FEEDBACK_RATINGS.unhelpful, consent.consentId);
    if (sent.kind === "sent") return { kind: "provided", consentId: consent.consentId };
    const cleanup = await withdrawConsentRecord(consent.consentId, request).catch(() => "failed" as const);
    return cleanup === "withdrawn" ? sent : { kind: "consent_left", consentId: consent.consentId, failure: sent.kind };
  } catch {
    return { kind: "unavailable" };
  }
}

export async function withdrawProvidedResult(request: AiRunRequest, consentId: string): Promise<"withdrawn" | FeedbackFailure> {
  try {
    const result = await withdrawConsentRecord(consentId, request);
    if (result === "withdrawn") return "withdrawn";
    return result === "signed_out" ? "unauthorized" : "withdraw_failed";
  } catch {
    return "withdraw_failed";
  }
}

export async function findProvidedConsent(signal: AbortSignal, request: AiRunRequest, runId: string): Promise<ProvidedConsentLookup> {
  try {
    const listed = await fetchConsents(signal, request);
    return listed.kind === "ready"
      ? { kind: "found", consentId: activeQualityImprovementConsent(listed.consents, runId)?.id ?? null }
      : { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}
