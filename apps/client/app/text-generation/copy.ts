import { TERMS_CONSENT_RELOAD_STEP, TERMS_CONSENT_REQUIRED_CAUSE } from "../consent/required-copy.js";
import type { TextRequestRejection } from "./hooks";

export const TEXT_RETRY_STORAGE_BLOCKED = "受付情報を消去できないため、再試行を停止しています。";

const requestRejectionGuides = {
  invalid: { cause: "依頼の内容を受け付けられなかったため、", next: "入力を見直して、生成ボタンからもう一度生成してください。" },
  conflict: { cause: "同じ依頼の受付状態と食い違ったため、", next: "生成ボタンからもう一度生成してください。" },
  not_found: { cause: "園が見つからないため、", next: "園を確認して、生成ボタンからもう一度生成してください。" },
  unavailable: { cause: "ログイン状態と園を確認できなかったため、", next: "接続を確認して、生成ボタンからもう一度生成してください。" },
  consent_required: { cause: TERMS_CONSENT_REQUIRED_CAUSE, next: `${TERMS_CONSENT_RELOAD_STEP}生成ボタンからもう一度生成してください。` },
} as const satisfies Record<TextRequestRejection["reason"], Readonly<{ cause: string; next: string }>>;

interface TextRequestRejectionCopy {
  readonly title: string;
  readonly message: string;
}

export function textRequestRejectionNotice(rejection: TextRequestRejection): TextRequestRejectionCopy {
  const guide = requestRejectionGuides[rejection.reason];
  const next = rejection.retry === "explicit" ? guide.next : TEXT_RETRY_STORAGE_BLOCKED;
  return { title: "生成の依頼は受け付けられませんでした", message: `${guide.cause}生成していません。入力はそのまま残っています。${next}` };
}
