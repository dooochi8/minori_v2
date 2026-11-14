import type { MailRunObservation } from "./generation-model";

const errorMessages: Readonly<Record<string, string>> = {
  unauthorized: "Sessionを確認できません。ログインし直してください。",
  forbidden: "現在の本人・園ではこの結果を表示できません。",
  not_found: "この結果は見つからないか、保持期限が過ぎています。",
  conflict: "同じ操作の受付状態と一致しません。結果を確認してから開き直してください。",
  invalid: "件名と本文を確認できるメール結果ではありません。",
};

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
        <p className="step-label">AI DRAFT</p>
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
  if (observation.kind === "observation_failed") return <section className="mail-compose-source mail-compose-source--notice" role="alert">
    <h2>受付済みの返信文面を確認できません</h2>
    <p>生成は受け付けられています。同じ結果の取得だけを再確認し、新しい生成は行いません。</p>
    <button className="mail-compose-secondary" type="button" onClick={onRetryObservation}>実行結果を再確認</button>
  </section>;
  const title = observation.kind === "waiting" ? "返信文面の結果を確認しています…"
    : observation.kind === "acceptance_unknown" ? "受付・処理結果を確認できません"
      : observation.kind === "empty" ? "返信文面は空の結果でした"
        : observation.kind === "refused" ? "返信文面の作成が拒否されました"
          : observation.kind === "cancelled" ? "返信文面の作成は中止されました"
            : observation.kind === "failed" ? "返信文面を作成できませんでした" : "メール結果を表示できません";
  const message = observation.kind === "acceptance_unknown" ? "処理が受け付けられた可能性があるため、自動で再送しません。この結果からの再生成も停止しています。"
    : observation.kind === "waiting" ? "同じ操作を送り直さず、この結果を確認します。以前の編集は結果ごとに保持しています。"
      : observation.kind === "error" ? errorMessages[observation.reason] ?? "接続または利用権限を確認できません。前の編集はこの画面内に保持しています。"
        : "完成した返信文面としては扱いません。以前の編集はこの画面内に保持しています。";
  return (
    <section className="mail-compose-source mail-compose-source--notice" role={observation.kind === "waiting" ? "status" : "alert"} aria-live="polite">
      <h2>{title}</h2><p>{message}</p>
      {observation.kind === "acceptance_unknown" && unknownRecovery === "confirm" ? <>
        <p>このタブに残っている同じ内容で受付を確認します。入力や引継ぎの選択は変えません。</p>
        <button className="mail-compose-secondary" type="button" disabled={recoveryPending} onClick={onConfirmUnknown}>同じ内容で受付を確認</button>
      </> : null}
      {observation.kind === "acceptance_unknown" && unknownRecovery === "discard" ? <>
        <p>再読み込みなどで送信内容が失われたため、この画面から受付を確認できません。履歴を確認してください。解除しても前の実行は取り消されません。再度生成すると重複する可能性があります。</p>
        <button className="mail-compose-secondary" type="button" disabled={recoveryPending} onClick={onDiscardUnknown}>重複の可能性を確認して受付不明を解除</button>
      </> : null}
    </section>
  );
}
