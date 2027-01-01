import type { TextFeatureId } from "@minori/contracts";
import type { ReactNode, RefObject } from "react";

import { ComposeConfirmedCard, ComposeSubmitCard } from "../compose-card.js";
import { GenerationDoneMark } from "../generation-done-mark.js";
import { useModalDialog } from "../platform/use-modal-dialog.js";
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

interface TextRecoveryAction {
  readonly disabled: boolean;
  readonly onPress: () => void;
}

export function TextRunCard<Draft>({ featureId, view, busy, succeededHere, actionClassName, recovery, messageRef, onRetryObservation, children }: {
  readonly featureId: TextFeatureId;
  readonly view: TextRunView<Draft>;
  readonly busy: boolean;
  readonly succeededHere: boolean;
  readonly actionClassName: "compose-secondary" | "compose-copy";
  readonly recovery: {
    readonly confirm: (TextRecoveryAction & { readonly note?: string }) | null;
    readonly discard: TextRecoveryAction | null;
  };
  readonly messageRef?: RefObject<HTMLParagraphElement | null>;
  readonly onRetryObservation: () => void;
  readonly children: (draft: Draft) => ReactNode;
}) {
  if (view.kind === "idle") return null;
  const failed = view.kind === "error" || view.kind === "failed";
  const { confirm, discard } = recovery;
  return (
    <section className={`compose-source compose-source--notice${failed ? " compose-source--error" : ""}`} aria-labelledby={`${featureId}-result-title`} aria-busy={busy}>
      <h2 id={`${featureId}-result-title`}>生成結果<GenerationDoneMark shown={view.kind === "draft" && succeededHere} /></h2>
      <p ref={messageRef} tabIndex={messageRef === undefined ? undefined : -1} role={failed ? "alert" : "status"}>{view.message}</p>
      {confirm?.note === undefined ? null : <p>{confirm.note}</p>}
      {confirm === null && discard !== null ? <p>前回の送信本文がこの画面に残っていないため、受付状況を確認できません。</p> : null}
      {confirm !== null || discard !== null ? (
        <div className="compose-check-actions">
          {confirm === null ? null : <button className={actionClassName} type="button" disabled={confirm.disabled} onClick={confirm.onPress}>受付状況を確認</button>}
          {discard === null ? null : <button className={confirm === null ? actionClassName : "compose-copy"} type="button" disabled={discard.disabled} onClick={discard.onPress}>受付不明を解除</button>}
        </div>
      ) : null}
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
            ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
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

export function TextUnknownRecoveryDialog({ featureId, locked, error, onStay, onDiscard }: {
  readonly featureId: TextFeatureId;
  readonly locked: boolean;
  readonly error: string | null;
  readonly onStay: () => void;
  readonly onDiscard: () => void;
}) {
  const { dialogRef, initialFocusRef } = useModalDialog();
  return (
    <dialog ref={dialogRef} className="compose-dialog" aria-labelledby={`${featureId}-recovery-title`} aria-describedby={`${featureId}-recovery-description`} onCancel={(event) => { event.preventDefault(); onStay(); }}>
      <h2 id={`${featureId}-recovery-title`}>受付不明を解除しますか？</h2>
      <p id={`${featureId}-recovery-description`}>前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります。解除は前回の生成の取消ではありません。受付不明の情報だけを解除し、次の生成は生成ボタンを押したときに始めます。</p>
      {error !== null ? <p role="alert">{error}</p> : null}
      <div className="compose-dialog__actions">
        <button ref={initialFocusRef} className="compose-dialog__stay" type="button" onClick={onStay}>解除せず戻る</button>
        <button className="compose-dialog__discard" type="button" disabled={locked} onClick={onDiscard}>解除する</button>
      </div>
    </dialog>
  );
}
