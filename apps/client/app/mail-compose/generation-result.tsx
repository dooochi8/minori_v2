import { mailGenerationNotice, type MailRunObservation } from "./generation-model";

export const MAIL_GENERATION_NOTICE_TITLE_ID = "mail-generation-notice-title";

export function MailGenerationResult({ observation, onRetryObservation, unknownRecovery, recoveryPending, onConfirmUnknown, onDiscardUnknown }: {
  readonly observation: MailRunObservation;
  readonly onRetryObservation: () => void;
  readonly unknownRecovery: "confirm" | "discard" | null;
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
  const notice = mailGenerationNotice(observation);
  if (notice === null) return null;
  const heading = <h2 id={MAIL_GENERATION_NOTICE_TITLE_ID} tabIndex={-1}>{notice.title}</h2>;
  if (observation.kind === "observation_failed") return <section className="mail-compose-source mail-compose-source--notice mail-compose-source--error" role="alert">
    {heading}<p>{notice.message}</p>
    <button className="mail-compose-secondary" type="button" onClick={onRetryObservation}>実行結果を再確認</button>
  </section>;
  return (
    <section className={`mail-compose-source mail-compose-source--notice${notice.urgent ? " mail-compose-source--error" : ""}`} role={notice.urgent ? "alert" : "status"} aria-live="polite">
      {heading}<p>{notice.message}</p>
      {observation.kind === "acceptance_unknown" && unknownRecovery === "confirm" ? <>
        <p>下のボタンで、同じ内容の依頼が受け付けられたかを確かめます。新しくは生成しません。</p>
        <button className="mail-compose-secondary" type="button" disabled={recoveryPending} onClick={onConfirmUnknown}>同じ内容で受付を確認</button>
      </> : null}
      {observation.kind === "acceptance_unknown" && unknownRecovery === "discard" ? <>
        <p>再読み込みなどで依頼の内容が消えたため、ここでは確かめられません。AI結果の一覧で確認してください。解除すると生成ボタンが使えますが、前の依頼と重なることがあります。</p>
        <button className="mail-compose-secondary" type="button" disabled={recoveryPending} onClick={onDiscardUnknown}>重複の可能性を確認して受付不明を解除</button>
      </> : null}
    </section>
  );
}
