import type { Ref } from "react";

import { mailGenerationNotice, mailNoticeAction, type MailRequestRejectionNotice, type MailRunObservation, type MailUnknownRecovery } from "./generation-model";

export function MailRunNotice({ observation, noticeRef, onRetryObservation, unknownRecovery, recoveryPending, onConfirmUnknown, onDiscardUnknown }: {
  readonly observation: MailRunObservation;
  readonly noticeRef: Ref<HTMLElement>;
  readonly onRetryObservation: () => void;
  readonly unknownRecovery: MailUnknownRecovery | null;
  readonly recoveryPending: boolean;
  readonly onConfirmUnknown: () => void;
  readonly onDiscardUnknown: () => void;
}) {
  const notice = mailGenerationNotice(observation);
  if (notice === null) return null;
  const action = mailNoticeAction(observation, unknownRecovery);
  return (
    <section ref={noticeRef} tabIndex={-1} className={`mail-compose-source mail-compose-source--notice${notice.needsAttention ? " mail-compose-source--error" : ""}`} role={notice.needsAttention ? "alert" : "status"}
      aria-live={notice.needsAttention ? undefined : "polite"}>
      <h2>{notice.title}</h2><p>{notice.message}</p>
      {action?.kind === "retry_observation" ? <button className="mail-compose-secondary" type="button" onClick={onRetryObservation}>{action.label}</button> : null}
      {action !== null && action.kind !== "retry_observation" ? <>
        <p>{action.guide}</p>
        <button className="mail-compose-secondary" type="button" disabled={recoveryPending} onClick={action.kind === "confirm_unknown" ? onConfirmUnknown : onDiscardUnknown}>{action.label}</button>
      </> : null}
    </section>
  );
}

export function MailRequestRejection({ notice, noticeRef }: {
  readonly notice: MailRequestRejectionNotice;
  readonly noticeRef: Ref<HTMLElement>;
}) {
  return (
    <section ref={noticeRef} tabIndex={-1} className="mail-compose-source mail-compose-source--notice mail-compose-source--error" role="alert">
      <h2>{notice.title}</h2><p>{notice.message}</p>
    </section>
  );
}
