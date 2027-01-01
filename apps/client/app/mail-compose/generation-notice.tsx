import type { ReactNode, Ref } from "react";

import { MAIL_RETRY_OBSERVATION_BUTTON, mailGenerationNotice } from "./copy";
import type { MailRunObservation } from "./generation-model";

export function MailRunNotice({ observation, noticeRef, messageRef, onRetryObservation, recovery }: {
  readonly observation: MailRunObservation;
  readonly noticeRef: Ref<HTMLElement>;
  readonly messageRef: Ref<HTMLParagraphElement>;
  readonly onRetryObservation: () => void;
  readonly recovery: ReactNode;
}) {
  const notice = mailGenerationNotice(observation);
  if (notice === null) return null;
  return (
    <section ref={noticeRef} tabIndex={-1} className={`compose-source compose-source--notice${notice.needsAttention ? " compose-source--error" : ""}`} role={notice.needsAttention ? "alert" : "status"}
      aria-live={notice.needsAttention ? undefined : "polite"}>
      <h2>{notice.title}</h2><p ref={messageRef} tabIndex={-1}>{notice.message}</p>
      {recovery}
      {observation.kind === "observation_failed" ? <button className="compose-secondary" type="button" onClick={onRetryObservation}>{MAIL_RETRY_OBSERVATION_BUTTON}</button> : null}
    </section>
  );
}
