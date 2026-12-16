import {
  FEEDBACK_RATINGS,
  QUALITY_IMPROVEMENT_CONSENT_VERSION,
  isConsentRecord,
  isFeedbackResponse,
  isPublicApiError,
  type FeedbackRating,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import type { AiRunRequest } from "./model";

const FEEDBACK_RESPONSE_LIMITS = {
  maxBytes: 4 * 1024,
  tooLargeError: "FEEDBACK_RESPONSE_TOO_LARGE",
  missingBodyError: "FEEDBACK_RESPONSE_BODY_MISSING",
};

export type FeedbackFailure = "unauthorized" | "not_found" | "not_rateable" | "snapshot_unavailable" | "consent_invalid" | "unavailable";

export type FeedbackResult =
  | Readonly<{ kind: "sent"; consentId: string | null }>
  | Readonly<{ kind: FeedbackFailure }>;

export type ProvideResult =
  | Readonly<{ kind: "provided"; consentId: string }>
  | Readonly<{ kind: FeedbackFailure }>;

export const FEEDBACK_FAILURE_MESSAGES: Readonly<Record<FeedbackFailure, string>> = {
  unauthorized: "ログインの有効期限が切れています。もう一度ログインしてからお試しください。",
  not_found: "このAI結果は評価できません。一覧から開き直してください。",
  not_rateable: "完了したAI結果だけを評価できます。",
  snapshot_unavailable: "この結果の本文は提供できません。保持期限を過ぎた可能性があります。",
  consent_invalid: "本文の提供への同意を確認できませんでした。もう一度お試しください。",
  unavailable: "送れませんでした。接続を確認して、もう一度お試しください。",
};

function mutationInit(body: unknown): RequestInit {
  return {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify(body),
  };
}

async function failureOf(response: Response): Promise<FeedbackFailure> {
  if (response.status === 401) return "unauthorized";
  if (response.status === 404) return "not_found";
  if (response.status !== 409) return "unavailable";
  const body: unknown = await readBoundedJson(response, FEEDBACK_RESPONSE_LIMITS).catch(() => null);
  if (!isPublicApiError(body)) return "unavailable";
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
      mutationInit(consentId === null ? { run_id: runId, rating } : { run_id: runId, rating, consent_id: consentId }),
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

export async function provideRunResult(request: AiRunRequest, runId: string): Promise<ProvideResult> {
  try {
    const response = await request("/api/v1/consents", mutationInit({
      purpose: "quality_improvement",
      resource_scope: runId,
      consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION,
    }));
    if (response.status !== 201) return { kind: await failureOf(response) };
    const record = await readBoundedJson(response, FEEDBACK_RESPONSE_LIMITS);
    if (!isConsentRecord(record) || record.purpose !== "quality_improvement" || record.resource_scope !== runId) {
      return { kind: "unavailable" };
    }
    const sent = await sendRunFeedback(request, runId, FEEDBACK_RATINGS.unhelpful, record.id);
    return sent.kind === "sent" ? { kind: "provided", consentId: record.id } : sent;
  } catch {
    return { kind: "unavailable" };
  }
}
