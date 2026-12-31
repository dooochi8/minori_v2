import { AI_FEATURE_SUSPENDED_MESSAGE } from "@minori/contracts";

import { TERMS_CONSENT_RELOAD_STEP, TERMS_CONSENT_REQUIRED_CAUSE, TERMS_CONSENT_REQUIRED_COPY, TERMS_CONSENT_REQUIRED_RELOAD_COPY, TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import type { TextFeatureAvailability } from "./client.js";
import type { TextRequestRejection, TextRequestRejectionReason } from "./hooks";

export type TextUnavailability = Exclude<TextFeatureAvailability, "available">;

interface TextUnavailableCopy {
  readonly heading: string;
  readonly blocked: string;
  readonly lead: string;
  readonly note: string;
}

const unavailableCopy = {
  unpublished: {
    heading: "この機能はまだ公開されていません",
    blocked: "この機能はまだ公開されていません。生成は始まりません。",
    lead: "現在は生成を開始できません。",
    note: "この環境ではまだ生成できません（準備中）。",
  },
  suspended: {
    heading: "この園では一時停止中です",
    blocked: `${AI_FEATURE_SUSPENDED_MESSAGE}生成は始まりません。`,
    lead: "現在は生成を開始できません。",
    note: AI_FEATURE_SUSPENDED_MESSAGE,
  },
  ai_key_unavailable: {
    heading: "園のAIの設定が必要です",
    blocked: "園のAIの設定が済むまで、生成は始まりません。",
    lead: "現在は生成を開始できません。",
    note: "園のAIの設定が済むまで、生成は始まりません。",
  },
  consent_required: {
    heading: TERMS_CONSENT_REQUIRED_COPY.title,
    blocked: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE,
    lead: TERMS_CONSENT_REQUIRED_RELOAD_COPY.retry,
    note: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE,
  },
} as const satisfies Record<TextUnavailability, TextUnavailableCopy>;

export function textUnavailableCopy(availability: TextUnavailability): TextUnavailableCopy {
  return unavailableCopy[availability];
}

export const TEXT_UNKNOWN_DISCARD_FAILED = "受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。";

export const TEXT_RETRY_STORAGE_BLOCKED = "受付情報を消去できないため、再試行を停止しています。";

const RELEASE_TO_GENERATE_AGAIN = "「受付不明を解除」を押すと、もう一度生成できます。";

const requestRejectionGuides = {
  invalid: { cause: "依頼の内容を受け付けられなかったため、", next: "入力を見直して、生成ボタンからもう一度生成してください。", afterRefusedConfirmation: RELEASE_TO_GENERATE_AGAIN },
  conflict: { cause: "同じ依頼の受付状態と食い違ったため、", next: "生成ボタンからもう一度生成してください。", afterRefusedConfirmation: RELEASE_TO_GENERATE_AGAIN },
  not_found: { cause: "園が見つからないため、", next: "園を確認して、生成ボタンからもう一度生成してください。", afterRefusedConfirmation: RELEASE_TO_GENERATE_AGAIN },
  unavailable: { cause: "ログイン状態と園を確認できなかったため、", next: "接続を確認して、生成ボタンからもう一度生成してください。", afterRefusedConfirmation: "接続を確認して、もう一度「受付状況を確認」を押してください。" },
  consent_required: { cause: TERMS_CONSENT_REQUIRED_CAUSE, next: `${TERMS_CONSENT_RELOAD_STEP}生成ボタンからもう一度生成してください。`, afterRefusedConfirmation: "別のタブで同意してから、もう一度「受付状況を確認」を押してください。" },
} as const satisfies Record<TextRequestRejectionReason, Readonly<{ cause: string; next: string; afterRefusedConfirmation: string }>>;

interface TextRequestRejectionCopy {
  readonly title: string;
  readonly message: string;
}

export function textRequestRejectionNotice(rejection: TextRequestRejection): TextRequestRejectionCopy {
  const guide = requestRejectionGuides[rejection.reason];
  const next = rejection.retry === "explicit" ? guide.next : TEXT_RETRY_STORAGE_BLOCKED;
  return { title: "生成の依頼は受け付けられませんでした", message: `${guide.cause}生成していません。入力はそのまま残っています。${next}` };
}

export function textRefusedConfirmationMessage(refusal: TextRequestRejectionReason): string {
  const { cause, afterRefusedConfirmation } = requestRejectionGuides[refusal];
  return `${cause}受付状況を確認できませんでした。この画面に書いた内容は保持しています。再読み込みすると失われます。${afterRefusedConfirmation}`;
}
