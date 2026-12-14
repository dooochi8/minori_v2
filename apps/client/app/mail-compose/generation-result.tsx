import type { Ref } from "react";

import type { MailUnknownRecovery } from "./copy";
import type { MailRunObservation } from "./generation-model";
import { MailRunNotice } from "./generation-notice";

export function MailGenerationResult({ observation, noticeRef, onRetryObservation, unknownRecovery, recoveryPending, onConfirmUnknown, onDiscardUnknown }: {
  readonly observation: MailRunObservation;
  readonly noticeRef: Ref<HTMLElement>;
  readonly onRetryObservation: () => void;
  readonly unknownRecovery: MailUnknownRecovery | null;
  readonly recoveryPending: boolean;
  readonly onConfirmUnknown: () => void;
  readonly onDiscardUnknown: () => void;
}) {
  if (observation.kind === "manual") return null;
  if (observation.kind === "completed") {
    return (
      <section className="mail-compose-source" aria-labelledby="mail-generated-title">
        <h2 id="mail-generated-title">生成した返信文面</h2>
        <p>AIの元出力です。下の編集欄を変更しても、この元出力は変わりません。</p>
        {observation.settlementPending ? <p role="status">文面は取得できています。利用量の確認は続いています。</p> : null}
        <details>
          <summary>元の件名・本文を確認する</summary>
          <h3>件名</h3><pre id="mail-generated-subject">{observation.original.subject}</pre>
          <h3>本文</h3><pre id="mail-generated-body">{observation.original.body}</pre>
        </details>
      </section>
    );
  }
  return <MailRunNotice observation={observation} noticeRef={noticeRef} onRetryObservation={onRetryObservation} unknownRecovery={unknownRecovery}
    recoveryPending={recoveryPending} onConfirmUnknown={onConfirmUnknown} onDiscardUnknown={onDiscardUnknown} />;
}
