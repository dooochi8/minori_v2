import type { TextFeatureId } from "@minori/contracts";
import type { ReactNode, RefObject } from "react";

import { ComposeConfirmedCard, ComposeSubmitCard } from "../compose-card.js";
import { GenerationDoneMark } from "../generation-done-mark.js";
import type { TextFeatureAvailability } from "./client.js";
import { textUnavailableCopy } from "./copy";
import { textSuspensionMessage, type TextRunState } from "./hooks";
import type { TextRunView } from "./run-view";

type TextSubmissionNotice = Extract<TextRunState, { readonly kind: "idle" | "ready" }>["submission"];

export function TextConfirmedCard({ featureId, titleRef, availability, readyMessage, disabled, onBack }: {
  readonly featureId: TextFeatureId;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  readonly availability: TextFeatureAvailability;
  readonly readyMessage: string;
  readonly disabled: boolean;
  readonly onBack: () => void;
}) {
  return (
    <ComposeConfirmedCard
      titleId={`${featureId}-confirmed-title`}
      heading="入力を確認しました"
      headingRef={titleRef}
      headingWidth="card"
      message={availability === "available" ? readyMessage : textUnavailableCopy(availability).blocked}
      disabled={disabled}
      onBack={onBack}
    />
  );
}

export function TextRunCard<Draft>({ featureId, view, busy, succeededHere, messageRef, recovery, actionClassName, onRetryObservation, children }: {
  readonly featureId: TextFeatureId;
  readonly view: TextRunView<Draft>;
  readonly busy: boolean;
  readonly succeededHere: boolean;
  readonly messageRef: RefObject<HTMLParagraphElement | null>;
  readonly recovery: ReactNode;
  readonly actionClassName: "compose-secondary" | "compose-copy";
  readonly onRetryObservation: () => void;
  readonly children: (draft: Draft) => ReactNode;
}) {
  if (view.kind === "idle" || view.kind === "access_denied") return null;
  const failed = view.kind === "error" || view.kind === "failed";
  return (
    <section className={`compose-source compose-source--notice${failed ? " compose-source--error" : ""}`} aria-labelledby={`${featureId}-result-title`} aria-busy={busy}>
      <h2 id={`${featureId}-result-title`}>生成結果<GenerationDoneMark shown={view.kind === "draft" && succeededHere} /></h2>
      <p ref={messageRef} tabIndex={-1} role={failed ? "alert" : "status"}>{view.message}</p>
      {recovery}
      {view.kind === "observation_failed" ? <button className={actionClassName} type="button" onClick={onRetryObservation}>実行状況を再確認</button> : null}
      {view.kind === "draft" ? (
        <>
          {view.settlementPending ? <p className="compose-source__warning">生成結果は取得済みです。利用分の精算は確認中です。</p> : null}
          {children(view.draft)}
        </>
      ) : null}
    </section>
  );
}

export function TextGenerateCard({ featureId, heading, note, submission, error, canGenerate, buttonLabel, titleRef, children }: {
  readonly featureId: TextFeatureId;
  readonly heading: string;
  readonly note: string;
  readonly submission: TextSubmissionNotice;
  readonly error: string | null;
  readonly canGenerate: boolean;
  readonly buttonLabel: string;
  readonly titleRef?: RefObject<HTMLHeadingElement | null>;
  readonly children?: ReactNode;
}) {
  return (
    <ComposeSubmitCard
      featureId={featureId}
      heading={heading}
      headingRef={titleRef}
      note={note}
      trigger={{ type: "submit" }}
      icon="write"
      buttonLabel={buttonLabel}
      canGenerate={canGenerate}
      notices={(
        <>
          {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、もう一度生成してください。"
            : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
          {submission?.kind === "suspended_rejected" ? <p className="form-message form-message--error" role="alert">{textSuspensionMessage(submission)}</p> : null}
          {error !== null ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
        </>
      )}
    >
      {children}
    </ComposeSubmitCard>
  );
}
