import type { MailReplyDraft } from "@minori/contracts";

import { GenerationDoneMark } from "../generation-done-mark.js";

export function MailGeneratedSource({ original, settlementPending, runSucceededHere }: {
  readonly original: MailReplyDraft;
  readonly settlementPending: boolean;
  readonly runSucceededHere: boolean;
}) {
  return (
    <section className="compose-source" aria-labelledby="mail-generated-title">
      <h2 id="mail-generated-title">生成した返信文面<GenerationDoneMark shown={runSucceededHere} /></h2>
      <p>AIの元出力です。下の編集欄を変更しても、この元出力は変わりません。</p>
      {settlementPending ? <p role="status">文面は取得できています。利用量の確認は続いています。</p> : null}
      <details>
        <summary>元の件名・本文を確認する</summary>
        <h3>件名</h3><pre id="mail-generated-subject">{original.subject}</pre>
        <h3>本文</h3><pre id="mail-generated-body">{original.body}</pre>
      </details>
    </section>
  );
}
