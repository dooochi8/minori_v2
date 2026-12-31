import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import type { TextUnavailability } from "../text-generation/copy";
import type { TextUnknownRecovery } from "../text-generation/hooks";
import type { MailKeptEditTargets, MailRunObservation } from "./generation-model";

export interface MailGenerationNotice {
  readonly title: string;
  readonly message: string;
  readonly needsAttention: boolean;
}

const unavailableButtons = {
  unpublished: "返信文面を生成（準備中）",
  suspended: "返信文面を生成（一時停止中）",
  ai_key_unavailable: "返信文面を生成（AIの設定が必要）",
  consent_required: "返信文面を生成（同意が必要）",
  search_cost_stopped: "返信文面を生成（利用額で停止中）",
} as const satisfies Record<TextUnavailability, string>;

export function mailUnavailableButton(availability: TextUnavailability): string {
  return unavailableButtons[availability];
}

const RETRY_AFTER_SETTLED = "材料を確認して、生成ボタンからもう一度生成してください。";

const errorMessages: Readonly<Record<string, string>> = {
  unauthorized: "ログイン状態を確認できません。ログインし直してください。",
  consent_required: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE,
  forbidden: "現在の本人・園ではこの結果を表示できません。",
  not_found: "この結果は見つからないか、保持期限が過ぎています。",
  conflict: "同じ操作の受付状態と一致しません。結果を確認してから開き直してください。",
  invalid: "件名と本文を確認できるメール結果ではありません。",
};

export function mailGenerationNotice(observation: MailRunObservation): MailGenerationNotice | null {
  switch (observation.kind) {
    case "manual":
    case "completed":
      return null;
    case "waiting":
      return { title: "返信文面の結果を確認しています…", message: "同じ操作を送り直さず、この結果を確認します。以前の編集は結果ごとに保持しています。", needsAttention: false };
    case "observation_failed":
      return { title: "受付済みの返信文面を確認できません", message: "生成は受け付けられています。同じ結果の取得だけを再確認し、新しい生成は行いません。", needsAttention: true };
    case "acceptance_unknown":
      return { title: "受付されたか確認できません", message: "正しい応答を受け取れなかったため、生成が受け付けられたか分かりません。二重に作らないよう、生成ボタンを止めています。", needsAttention: true };
    case "settlement_unknown":
      return { title: "受付済みの処理結果を確認できません", message: "生成は受け付けられています。結果の確定を待つあいだ、二重に作らないよう生成ボタンを止めています。しばらくしてから画面を開き直してください。", needsAttention: true };
    case "empty":
      return { title: "返信文面は空の結果でした", message: RETRY_AFTER_SETTLED, needsAttention: true };
    case "refused":
      return { title: "返信文面の作成が拒否されました", message: `材料の書き方を見直してください。${RETRY_AFTER_SETTLED}`, needsAttention: true };
    case "cancelled":
      return { title: "返信文面の作成は中止されました", message: RETRY_AFTER_SETTLED, needsAttention: true };
    case "failed":
      return { title: "返信文面を作成できませんでした", message: `処理が途中で失敗しました。${RETRY_AFTER_SETTLED}`, needsAttention: true };
    case "error":
      return { title: "メール結果を表示できません", message: errorMessages[observation.reason] ?? "接続または利用権限を確認できません。前の編集はこの画面内に保持しています。", needsAttention: true };
  }
}

export type MailNoticeAction =
  | Readonly<{ kind: "retry_observation"; button: string }>
  | Readonly<{ kind: "unknown_recovery"; recovery: TextUnknownRecovery; guide: string; button: string }>;

const RETRY_OBSERVATION_BUTTON = "実行結果を再確認";

const unknownRecoveryGuides = {
  confirm: { guide: "下のボタンで、同じ内容の依頼が受け付けられたかを確かめます。新しくは生成しません。", button: "同じ内容で受付を確認" },
  discard: { guide: "再読み込みなどで依頼の内容が消えたため、ここでは確かめられません。AI結果の一覧で確認してください。解除すると生成ボタンが使えますが、前の依頼と重なることがあります。", button: "重複の可能性を確認して受付不明を解除" },
} as const satisfies Record<TextUnknownRecovery, Readonly<{ guide: string; button: string }>>;

export function mailNoticeAction(observation: MailRunObservation, unknownRecovery: TextUnknownRecovery | null): MailNoticeAction | null {
  switch (observation.kind) {
    case "observation_failed":
      return { kind: "retry_observation", button: RETRY_OBSERVATION_BUTTON };
    case "acceptance_unknown":
      return unknownRecovery === null ? null : { kind: "unknown_recovery", recovery: unknownRecovery, ...unknownRecoveryGuides[unknownRecovery] };
    case "manual":
    case "waiting":
    case "completed":
    case "empty":
    case "refused":
    case "failed":
    case "cancelled":
    case "settlement_unknown":
    case "error":
      return null;
  }
}

export function mailKeptEditsLead(targets: MailKeptEditTargets): string {
  switch (targets.kind) {
    case "manual":
      return "生成前の手動編集へ戻れます。";
    case "results":
    case "results_and_manual": {
      const destinations = targets.kind === "results" ? "ほかの結果の下書き" : "ほかの結果の下書きと生成前の手動編集";
      const current = targets.currentPosition === null ? "" : `いまは${targets.currentPosition}つ目の結果です。`;
      return `${destinations}へ戻れます。結果の番号は、この画面で開いた順です。${current}`;
    }
  }
}
