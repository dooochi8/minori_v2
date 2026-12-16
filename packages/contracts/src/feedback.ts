import { isConsentIdentifier } from "./consent.js";
import { hasExactKeys, isRecord } from "./record.js";
import { isRunIdentifier } from "./run-history.js";

export const FEEDBACK_RATINGS = { helpful: 1, unhelpful: -1 } as const;

export type FeedbackRating = (typeof FEEDBACK_RATINGS)[keyof typeof FEEDBACK_RATINGS];

export const FEEDBACK_SNAPSHOT_RETENTION_DAYS = 90;

export function isFeedbackRating(value: unknown): value is FeedbackRating {
  return value === FEEDBACK_RATINGS.helpful || value === FEEDBACK_RATINGS.unhelpful;
}

export type FeedbackInput =
  | Readonly<{ run_id: string; rating: typeof FEEDBACK_RATINGS.helpful; consent_id: null }>
  | Readonly<{ run_id: string; rating: typeof FEEDBACK_RATINGS.unhelpful; consent_id: string | null }>;

export interface FeedbackResponse {
  feedback_id: string;
  consent_id: string | null;
}

export type FeedbackInputValidation =
  | Readonly<{ ok: true; value: FeedbackInput }>
  | Readonly<{ ok: false; reason: "invalid" | "consent_requires_unhelpful" }>;

export function validateFeedbackInput(input: unknown): FeedbackInputValidation {
  if (!isRecord(input)) return { ok: false, reason: "invalid" };
  const withConsent = Object.hasOwn(input, "consent_id");
  if (!hasExactKeys(input, withConsent ? ["run_id", "rating", "consent_id"] : ["run_id", "rating"])) {
    return { ok: false, reason: "invalid" };
  }
  const { run_id: runId, rating } = input;
  const consentId = withConsent ? input.consent_id : null;
  if (!isRunIdentifier(runId) || !isFeedbackRating(rating) || (consentId !== null && !isConsentIdentifier(consentId))) {
    return { ok: false, reason: "invalid" };
  }
  if (rating === FEEDBACK_RATINGS.helpful) {
    return consentId === null
      ? { ok: true, value: { run_id: runId, rating, consent_id: null } }
      : { ok: false, reason: "consent_requires_unhelpful" };
  }
  return { ok: true, value: { run_id: runId, rating, consent_id: consentId } };
}

export function isFeedbackResponse(value: unknown): value is FeedbackResponse {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["feedback_id", "consent_id"]) &&
    typeof value.feedback_id === "string" &&
    value.feedback_id.length > 0 &&
    (value.consent_id === null || isConsentIdentifier(value.consent_id))
  );
}
