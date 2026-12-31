import type { TextFeatureId } from "@minori/contracts";
import type { ReactNode, RefObject } from "react";

import { GenerationDoneMark } from "../generation-done-mark.js";
import { JellyLabel } from "../jelly-label.js";
import { useModalDialog } from "../platform/use-modal-dialog.js";
import type { TextFeatureAvailability } from "./client.js";
import { textUnavailableCopy } from "./copy";
import { textSuspensionMessage, type TextRunState } from "./hooks";
import type { TextRunView } from "./run-view";

type TextSubmissionNotice = Extract<TextRunState, { readonly kind: "idle" | "ready" }>["submission"];

export function TextInputCard({ featureId, heading, privacyNote, onContinue, children }: {
  readonly featureId: TextFeatureId;
  readonly heading: string;
  readonly privacyNote: string;
  readonly onContinue: (() => void) | null;
  readonly children: ReactNode;
}) {
  return (
    <section className="compose-card" aria-labelledby={`${featureId}-input-title`}>
      <div className="compose-card__heading">
        <h2 id={`${featureId}-input-title`}>{heading}</h2>
        <span className="compose-badge">下書き</span>
      </div>
      {children}
      <p className="compose-privacy">{privacyNote}</p>
      {onContinue !== null ? (
        <div className="compose-check-actions">
          <button className="compose-secondary form-primary-button" type="button" onClick={onContinue}>確認へ進む</button>
        </div>
      ) : null}
    </section>
  );
}

export function TextConfirmedCard({ featureId, titleRef, availability, readyMessage, disabled, onBack }: {
  readonly featureId: TextFeatureId;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  readonly availability: TextFeatureAvailability;
  readonly readyMessage: string;
  readonly disabled: boolean;
  readonly onBack: () => void;
}) {
  return (
    <section className="compose-card" role="status" aria-labelledby={`${featureId}-confirmed-title`}>
      <h2 ref={titleRef} tabIndex={-1} id={`${featureId}-confirmed-title`}>入力を確認しました</h2>
      <p className="compose-privacy">{availability === "available" ? readyMessage : textUnavailableCopy(availability).blocked}</p>
      <button className="compose-copy" type="button" disabled={disabled} onClick={onBack}>入力に戻る</button>
    </section>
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
    <section className="compose-submit-card" aria-labelledby={`${featureId}-generate-title`}>
      <div>
        <h2 ref={titleRef} tabIndex={titleRef === undefined ? undefined : -1} id={`${featureId}-generate-title`}>{heading}</h2>
        <p id={`${featureId}-generation-note`} className="compose-submit-card__note">{note}</p>
        {children}
      </div>
      {submission?.kind === "quota_rejected" ? <p className="form-message form-message--error" role="alert">{submission.retry === "explicit"
        ? "利用枠を超えています。入力と編集内容は保持しています。利用枠を確認してから、生成ボタンで再試行してください。"
        : "利用枠を超えています。送信情報を消去できないため、再送を止めています。入力と編集内容は保持しています。"}</p> : null}
      {submission?.kind === "suspended_rejected" ? <p className="form-message form-message--error" role="alert">{textSuspensionMessage(submission)}</p> : null}
      {error !== null ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
      <button className="compose-generate form-primary-button" type="submit" disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby={`${featureId}-generation-note`}>
        <JellyLabel icon="write">{buttonLabel}</JellyLabel>
      </button>
    </section>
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
