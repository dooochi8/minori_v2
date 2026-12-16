import { FEEDBACK_RATINGS, type FeedbackRating } from "@minori/contracts";
import { useId, useState } from "react";

import { withdrawConsentRecord } from "../consent/model";
import { TextResultBody } from "../text-result/components";
import { FEEDBACK_FAILURE_MESSAGES, provideRunResult, sendRunFeedback, type FeedbackFailure } from "./feedback";
import type { AiRunRequest } from "./model";
import "./feedback.css";

type FeedbackStep =
  | Readonly<{ kind: "unrated" }>
  | Readonly<{ kind: "rated"; rating: FeedbackRating }>
  | Readonly<{ kind: "provided"; consentId: string }>
  | Readonly<{ kind: "withdrawn" }>;

const RATING_CHOICES: readonly { readonly rating: FeedbackRating; readonly label: string }[] = [
  { rating: FEEDBACK_RATINGS.helpful, label: "役に立った" },
  { rating: FEEDBACK_RATINGS.unhelpful, label: "よくなかった" },
];

const WITHDRAW_FAILED_MESSAGE = "提供を取り消せませんでした。時間をおいて、もう一度お試しください。";

function ratedAs(step: FeedbackStep): FeedbackRating | null {
  if (step.kind === "rated") return step.rating;
  return step.kind === "unrated" ? null : FEEDBACK_RATINGS.unhelpful;
}

export function RunFeedback({
  runId,
  featureId,
  textContent,
  request = fetch,
}: {
  readonly runId: string;
  readonly featureId: string;
  readonly textContent: string | null;
  readonly request?: AiRunRequest;
}) {
  const titleId = useId();
  const [step, setStep] = useState<FeedbackStep>({ kind: "unrated" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = ratedAs(step);

  const run = async (action: () => Promise<FeedbackStep | FeedbackFailure | "withdraw_failed">) => {
    setPending(true);
    setError(null);
    const next = await action();
    setPending(false);
    if (next === "withdraw_failed") setError(WITHDRAW_FAILED_MESSAGE);
    else if (typeof next === "string") setError(FEEDBACK_FAILURE_MESSAGES[next]);
    else setStep(next);
  };

  const rate = (rating: FeedbackRating) => run(async () => {
    const sent = await sendRunFeedback(request, runId, rating);
    return sent.kind === "sent" ? { kind: "rated", rating } : sent.kind;
  });

  const provide = () => run(async () => {
    const provided = await provideRunResult(request, runId);
    return provided.kind === "provided" ? { kind: "provided", consentId: provided.consentId } : provided.kind;
  });

  const withdraw = (consentId: string) => run(async () => {
    const result = await withdrawConsentRecord(consentId, request);
    return result === "withdrawn" ? { kind: "withdrawn" } : result === "signed_out" ? "unauthorized" : "withdraw_failed";
  });

  return (
    <section className="ai-results-feedback" aria-labelledby={titleId}>
      <h2 id={titleId}>この結果の評価</h2>
      <p className="ai-results-feedback__note">評価だけでは、結果の本文は送りません。</p>
      {step.kind === "provided" ? null : (
        <div className="ai-results-feedback__choices" role="group" aria-label="評価">
          {RATING_CHOICES.map(({ rating, label }) => (
            <button
              key={rating}
              className="secondary-button"
              type="button"
              aria-pressed={current === rating}
              disabled={pending}
              onClick={() => void rate(rating)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {step.kind === "rated" && step.rating === FEEDBACK_RATINGS.helpful ? (
        <p className="ai-results-feedback__status" role="status">評価を送りました。ありがとうございます。</p>
      ) : null}
      {step.kind === "rated" && step.rating === FEEDBACK_RATINGS.unhelpful ? (
        <div className="ai-results-feedback__offer">
          <p role="status">評価を送りました。ありがとうございます。</p>
          {textContent === null ? null : (
            <>
              <h3>改善のために本文を提供しますか（任意）</h3>
              <p>提供すると、下の本文の写しを AI の品質改善のために保存します。提供しなくても評価は届いています。提供はあとから取り消せて、取り消すと写しを削除します。</p>
              <div className="ai-results-feedback__snapshot" role="region" aria-label="提供する本文" tabIndex={0}>
                <TextResultBody featureId={featureId} content={textContent} />
              </div>
              <div className="ai-results-feedback__choices">
                <button type="button" disabled={pending} onClick={() => void provide()}>
                  {pending ? "送っています…" : "この本文を提供する"}
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}
      {step.kind === "provided" ? (
        <div className="ai-results-feedback__offer">
          <p role="status">評価と本文を提供しました。ご協力ありがとうございます。</p>
          <button className="secondary-button" type="button" disabled={pending} onClick={() => void withdraw(step.consentId)}>
            {pending ? "取り消しています…" : "提供を取り消す"}
          </button>
        </div>
      ) : null}
      {step.kind === "withdrawn" ? (
        <p className="ai-results-feedback__status" role="status">提供を取り消しました。提供した本文の写しは削除しました。</p>
      ) : null}
      {error === null ? null : <p className="form-message form-message--error" role="alert">{error}</p>}
    </section>
  );
}
