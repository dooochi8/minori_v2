import { FEEDBACK_RATINGS, FEEDBACK_SNAPSHOT_RETENTION_DAYS, type FeedbackRating } from "@minori/contracts";
import { useId, useRef, useState } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { TextResultBody } from "../text-result/components";
import {
  FEEDBACK_FAILURE_MESSAGES,
  findProvidedConsent,
  provideRunResult,
  sendRunFeedback,
  withdrawProvidedResult,
  type FeedbackFailure,
} from "./feedback";
import type { AiRunRequest } from "./model";
import "./feedback.css";
import { apiFetch } from "../platform/api-fetch.js";
import { PassingStatus } from "../passing-status";

type Outcome = Readonly<{ step?: FeedbackStep; failure?: FeedbackFailure }>;

type FeedbackStep =
  | Readonly<{ kind: "unrated" }>
  | Readonly<{ kind: "rated"; rating: FeedbackRating }>
  | Readonly<{ kind: "provided"; consentId: string; justNow: boolean }>
  | Readonly<{ kind: "withdrawn" }>;

const RATING_CHOICES: readonly { readonly rating: FeedbackRating; readonly label: string }[] = [
  { rating: FEEDBACK_RATINGS.helpful, label: "役に立った" },
  { rating: FEEDBACK_RATINGS.unhelpful, label: "よくなかった" },
];

function ratedAs(step: FeedbackStep): FeedbackRating | null {
  if (step.kind === "rated") return step.rating;
  return step.kind === "unrated" ? null : FEEDBACK_RATINGS.unhelpful;
}

type FeedbackStatus = { readonly text: string; readonly passing: boolean };

function statusOf(step: FeedbackStep): FeedbackStatus {
  switch (step.kind) {
    case "unrated":
      return { text: "", passing: false };
    case "rated":
      return { text: "評価を送りました。ありがとうございます。", passing: true };
    case "provided":
      return step.justNow
        ? { text: "評価と本文を提供しました。ご協力ありがとうございます。", passing: true }
        : { text: "この結果の本文の提供に同意しています。", passing: false };
    case "withdrawn":
      return { text: "提供を取り消しました。提供した本文の写しは削除しました。", passing: false };
  }
}

export function RunFeedback({
  runId,
  featureId,
  textContent,
  request = apiFetch,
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
  const [actionCount, setActionCount] = useState(0);
  const [lookupFailed, setLookupFailed] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const provideRef = useRef<HTMLButtonElement>(null);
  const withdrawRef = useRef<HTMLButtonElement>(null);
  const current = ratedAs(step);
  const status = statusOf(step);
  const offersSnapshot = textContent !== null && step.kind === "rated" && step.rating === FEEDBACK_RATINGS.unhelpful;

  useKeyedSubscription(`run-feedback:${runId}`, (signal) => {
    if (textContent === null) return;
    void findProvidedConsent(signal, request, runId).then((lookup) => {
      if (signal.aborted) return;
      if (lookup.kind === "unknown") {
        setLookupFailed(true);
        return;
      }
      const { consentId } = lookup;
      if (consentId === null) return;
      setStep((previous) => previous.kind === "unrated" ? { kind: "provided", consentId, justNow: false } : previous);
    });
  });

  useFocusOnChange(actionCount, () => {
    if (actionCount === 0) return null;
    if (step.kind === "provided") return withdrawRef.current;
    return offersSnapshot ? provideRef.current : titleRef.current;
  });

  const perform = async (action: () => Promise<Outcome>) => {
    setPending(true);
    setError(null);
    try {
      const { step: next, failure } = await action();
      if (failure !== undefined) setError(FEEDBACK_FAILURE_MESSAGES[failure]);
      if (next === undefined) return;
      setStep(next);
      setLookupFailed(false);
      setActionCount((count) => count + 1);
    } finally {
      setPending(false);
    }
  };

  const rate = (rating: FeedbackRating) => perform(async () => {
    const sent = await sendRunFeedback(request, runId, rating);
    return sent.kind === "sent" ? { step: { kind: "rated", rating } } : { failure: sent.kind };
  });

  const provide = () => perform(async () => {
    const provided = await provideRunResult(request, runId);
    if (provided.kind === "provided") return { step: { kind: "provided", consentId: provided.consentId, justNow: true } };
    if (provided.kind === "consent_left") {
      return { step: { kind: "provided", consentId: provided.consentId, justNow: false }, failure: provided.failure };
    }
    return { failure: provided.kind };
  });

  const withdraw = (consentId: string) => perform(async () => {
    const result = await withdrawProvidedResult(request, consentId);
    return result === "withdrawn" ? { step: { kind: "withdrawn" } } : { failure: result };
  });

  return (
    <section className="ai-results-feedback" aria-labelledby={titleId}>
      <h2 id={titleId} ref={titleRef} tabIndex={-1}>この結果の評価</h2>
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
      <p className="ai-results-feedback__status" role="status"><PassingStatus occurrence={step} passing={status.passing}>{status.text}</PassingStatus></p>
      {lookupFailed ? (
        <p className="ai-results-feedback__note">前に本文を提供したかどうかを確認できませんでした。時間をおいて開き直してください。</p>
      ) : null}
      {offersSnapshot ? (
        <div className="ai-results-feedback__offer">
          <h3>改善のために本文を提供しますか（任意）</h3>
          <p>
            提供すると、下の本文の写しを AI の品質改善のために保存します。提供しなくても評価は届いています。写しは提供から{FEEDBACK_SNAPSHOT_RETENTION_DAYS}日で自動で削除し、それより前でも取り消すとすぐに削除します。
          </p>
          <div className="ai-results-feedback__snapshot" role="region" aria-label="提供する本文" tabIndex={0}>
            <TextResultBody featureId={featureId} content={textContent} />
          </div>
          <div className="ai-results-feedback__choices">
            <button ref={provideRef} type="button" disabled={pending} onClick={() => void provide()}>
              {pending ? "送っています…" : "この本文を提供する"}
            </button>
          </div>
        </div>
      ) : null}
      {step.kind === "provided" ? (
        <div className="ai-results-feedback__offer">
          <p>写しは提供から{FEEDBACK_SNAPSHOT_RETENTION_DAYS}日で自動で削除します。</p>
          <button
            ref={withdrawRef}
            className="secondary-button"
            type="button"
            disabled={pending}
            onClick={() => void withdraw(step.consentId)}
          >
            {pending ? "取り消しています…" : "提供を取り消す"}
          </button>
        </div>
      ) : null}
      {error === null ? null : <p className="form-message form-message--error" role="alert">{error}</p>}
    </section>
  );
}
