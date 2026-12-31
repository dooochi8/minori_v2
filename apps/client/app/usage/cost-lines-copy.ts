import { COST_LINE_MAX_JPY, COST_LINE_MIN_JPY, type CostLineReached, type CostLinesErrorCode } from "@minori/contracts";

import { ROLE_LABELS } from "../role-labels.js";

export const COST_LINES_ID = "cost-lines";
export const COST_LINES_PATH = `/usage#${COST_LINES_ID}`;
export const COST_LINES_LINK = "今月の利用額を確かめる";

export const COST_LINE_MAX_LABEL = `${COST_LINE_MAX_JPY.toLocaleString("ja-JP")}円`;
export const COST_LINE_RANGE_LABEL = `${COST_LINE_MIN_JPY}円から${COST_LINE_MAX_LABEL}まで`;

export const COST_LINES_ESTIMATE = "金額は、使った量からこのアプリが計算した見積もりです。AI事業者の請求書の金額とは違うことがあります。";

interface CostNote {
  readonly title: string;
  readonly body: string;
}

export const COST_REACHED_NOTES = {
  warning: { title: "知らせる額に達しました。", body: "止める額に達すると、ぬりえ、イラスト、絵本ソムリエを止めます。" },
  stop: { title: "止める額で作れないAppがあります。", body: `止める額に達したか、次の1回で超えます。検索しない文章のAppは使えます。止まったAppは、来月1日（日本時間）に、また作れます。止める額（${COST_LINE_MAX_LABEL}まで）を上げて、次の1回が収まれば、すぐに作れます。` },
} as const satisfies Record<CostLineReached, CostNote>;

export const STOP_LINE_BELOW_ONE_IMAGE_NOTE: CostNote = {
  title: "いまの額の設定では、画像を作れません。", body: "止める額が、画像1枚分の見積もりより低くなっています。画像を使うときは、止める額を上げてください。検索しない文章のAppは使えます。",
};

export function costStoppedNote(stoppedNames: string): string {
  return `止める額に達すると、${stoppedNames}は翌月1日（日本時間）まで作れません。検索しない文章のAppは止まりませんが、利用額には含みます。`;
}

export type CostLinesFailure = CostLinesErrorCode | "OUTCOME_UNKNOWN";

const TRY_LATER = "いまは額を変更できませんでした。しばらくしてからもう一度お試しください。";

export const COST_LINES_FAILURE_MESSAGES = {
  INVALID_REQUEST: "入力内容を確認してください。",
  COST_LINES_NOT_ALLOWED: `額は${COST_LINE_RANGE_LABEL}の整数で、知らせる額を止める額以下にしてください。`,
  UNTRUSTED_ORIGIN: TRY_LATER,
  VERIFIED_SESSION_REQUIRED: "ログインの有効期限が切れました。ログインし直してください。",
  COST_LINES_OWNER_REQUIRED: `額を変更できるのは${ROLE_LABELS.owner}だけです。`,
  ORGANIZATION_NOT_FOUND: "この園を確認できません。園の選択と所属を確かめてください。",
  COST_LINES_CHANGED: "開いた後に、額が別の画面で変わりました。いまの額を確かめてから、もう一度変更してください。",
  COST_LINES_UNAVAILABLE: TRY_LATER,
  OUTCOME_UNKNOWN: "変更できたか確認できませんでした。いまの額を確かめてください。",
} as const satisfies Record<CostLinesFailure, string>;
