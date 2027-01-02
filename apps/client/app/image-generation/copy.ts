import { AI_FEATURE_SUSPENDED_MESSAGE, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, ORGANIZATION_COST_STOPPED_MESSAGE } from "@minori/contracts";

import { IMAGE_ACCEPTANCE_CHECK_NOTE } from "../acceptance-recovery/table.js";
import type { ComposeLeaveDialogCopy } from "../compose-leave";
import { TERMS_CONSENT_REQUIRED_RELOAD_COPY, TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import type { ImageAvailability, ImageFeatureId, ImageGenerationSituation, ImageRefusal, RefusedGardenStop, UnreadableRunReason } from "./model";

export type ImageAvailabilityNoticeKind = "unavailable" | "suspended" | "consent_required" | "error" | "retrying";

export type ImageAvailabilityNoticeCopy =
  | Readonly<{ layout: "message"; title: string; message: string }>
  | Readonly<{ layout: "retry"; title: string; retryButton: string; retryPending: boolean }>;

const RETRY_AVAILABILITY_BUTTON = "利用状態を再確認";
const CONSENT_REQUIRED_NOTICE = { layout: "message", title: TERMS_CONSENT_REQUIRED_RELOAD_COPY.title, message: TERMS_CONSENT_REQUIRED_RELOAD_COPY.retry } as const;

const availabilityNotices = {
  nurie: {
    unavailable: { layout: "message", title: "ぬりえはまだ生成できません。", message: "入力と確認までは進められます。" },
    suspended: { layout: "message", title: AI_FEATURE_SUSPENDED_MESSAGE, message: "入力と確認までは進められます。" },
    consent_required: CONSENT_REQUIRED_NOTICE,
    error: { layout: "retry", title: "生成できるか確認できません。", retryButton: RETRY_AVAILABILITY_BUTTON, retryPending: false },
    retrying: { layout: "retry", title: "生成できるか確認しています…", retryButton: RETRY_AVAILABILITY_BUTTON, retryPending: true },
  },
  illust: {
    unavailable: { layout: "message", title: "イラストはまだ生成できません。", message: "入力と確認までは進められます。" },
    suspended: { layout: "message", title: AI_FEATURE_SUSPENDED_MESSAGE, message: "入力と確認までは進められます。" },
    consent_required: CONSENT_REQUIRED_NOTICE,
    error: { layout: "retry", title: "生成できるか確認できません。", retryButton: RETRY_AVAILABILITY_BUTTON, retryPending: false },
    retrying: { layout: "retry", title: "生成できるか確認しています…", retryButton: RETRY_AVAILABILITY_BUTTON, retryPending: true },
  },
} as const satisfies Record<ImageFeatureId, Record<ImageAvailabilityNoticeKind, ImageAvailabilityNoticeCopy>>;

export interface ImageResultCopy {
  readonly submittingTitle: string;
  readonly savedHeading: string;
}

export const imageResultCopy = {
  nurie: { submittingTitle: "ぬりえの生成を受け付けています", savedHeading: "保存したぬりえ" },
  illust: { submittingTitle: "イラストの生成を受け付けています", savedHeading: "保存したイラスト" },
} as const satisfies Record<ImageFeatureId, ImageResultCopy>;

const MISSING_RUN = "見つからない実行です。読み直しても変わりません。";
const OTHER_GARDEN_RUN = "このURLの実行は、いまの園では開けません。読み直しても変わりません。";
const otherFeatureRun = (name: string) => `${name}の実行ではありません。読み直しても変わりません。元の結果はAI結果の履歴で探せます。`;
const START_NEW_GENERATION = "新しく生成するときは、入力内容を確認してから、生成ボタンを押してください。";

const unreadableRunCopy = {
  nurie: { missing: MISSING_RUN, other_garden: OTHER_GARDEN_RUN, other_feature: otherFeatureRun("ぬりえ") },
  illust: { missing: MISSING_RUN, other_garden: OTHER_GARDEN_RUN, other_feature: otherFeatureRun("イラスト") },
} as const satisfies Record<ImageFeatureId, Record<UnreadableRunReason, string>>;

export function unreadableRunMessage(featureId: ImageFeatureId, reason: UnreadableRunReason, availability: ImageAvailability): string {
  const why = unreadableRunCopy[featureId][reason];
  return availability === "available" ? `${why}${START_NEW_GENERATION}` : why;
}

const GARDEN_STOP_MESSAGES = {
  ai_key_unavailable: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE,
  cost_stopped: ORGANIZATION_COST_STOPPED_MESSAGE,
} as const satisfies Record<RefusedGardenStop, string>;

export function imageRefusalMessage(refusal: Exclude<ImageRefusal, { kind: "conflict" }>): string {
  switch (refusal.kind) {
    case "rejected": return refusal.message;
    case "consent_required": return TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE;
    case "garden_stopped": return GARDEN_STOP_MESSAGES[refusal.stop];
    case "unauthorized": return "ログインの有効期限が切れました。ログインし直してください。";
  }
}

export const imageComposeCopy = {
  inputNote: "入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。",
  confirmedHeading: "入力内容を確認しました",
  confirmedUnavailable: "利用できる状態になるまで、生成は始まりません。",
} as const;

const imageLeaveConsequence = { navigationLead: "この編集画面から移動すると", afterDiscard: "自動保存はされません。" } as const;

export const imageLeaveDialogCopy = {
  nurie: { prefix: "nurie", discardedInput: "入力したテーマと対象年齢", ...imageLeaveConsequence },
  illust: { prefix: "illust", discardedInput: "入力した内容と画風", ...imageLeaveConsequence },
} as const satisfies { readonly [Feature in ImageFeatureId]: ComposeLeaveDialogCopy & { readonly prefix: Feature } };

export function imageAvailabilityNotice(featureId: ImageFeatureId, availability: ImageAvailability): ImageAvailabilityNoticeCopy | null {
  switch (availability) {
    case "available":
    case "loading":
    case "ai_key_unavailable":
    case "cost_stopped":
    case "stop_line_below_one_image":
    case "external_ai_needed":
    case "external_ai_reload":
    case "external_ai_unconfirmed":
      return null;
    case "unavailable":
    case "suspended":
    case "consent_required":
    case "error":
    case "retrying":
      return availabilityNotices[featureId][availability];
  }
}

export interface ImageGenerationGuide {
  readonly note: string;
  readonly button: string;
}

const BUSY_NOTE = "生成結果を確認しています。重複して送信しないで、このままお待ちください。";
const CHECKING_NOTE = "生成できるか確認しています。";
const CHECKING_BUTTON = "生成できるか確認中…";
const UNAVAILABLE_NOTE = "この機能はまだ公開されていないため、生成できません。入力と確認までは進められます。";
const SUSPENDED_NOTE = `${AI_FEATURE_SUSPENDED_MESSAGE}入力と確認までは進められます。`;
const AI_KEY_NOTE = `${ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE}入力と確認までは進められます。`;
const COST_NOTE = `${ORGANIZATION_COST_STOPPED_MESSAGE}入力と確認までは進められます。`;
const LOW_LINE_NOTE = "止める額が画像1枚分の見積もりより低いため、作れません。入力と確認までは進められます。";
const EXTERNAL_AI_NEEDED_NOTE = `${EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE}上の「許可してAIを使う」を押すと、入力した内容を残したまま生成できます。`;
const EXTERNAL_AI_RELOAD_NOTE = `${EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE}上の案内のとおり、画面を再読み込みしてください。入力した内容は消えるため、必要なら先に写しておいてください。`;
const EXTERNAL_AI_UNCONFIRMED_NOTE = "外部のAI事業者へ送る許可を確認できません。上の「もう一度確認する」から確かめてください。入力した内容は残ります。";
const ERROR_NOTE = "生成できるか確認できません。上の「利用状態を再確認」から確かめてください。";
const RUN_CHECK_NOTE = "「状態を再確認」で元の実行を確認してから、再生成してください。入力内容は保持しています。";

const generationGuides = {
  nurie: {
    busy: { note: BUSY_NOTE, button: "生成しています…" },
    run_check: { note: RUN_CHECK_NOTE, button: "状態の再確認が必要です" },
    acceptance_check: { note: IMAGE_ACCEPTANCE_CHECK_NOTE, button: "状態の再確認が必要です" },
    checking: { note: CHECKING_NOTE, button: CHECKING_BUTTON },
    unavailable: { note: UNAVAILABLE_NOTE, button: "ぬりえを生成（準備中）" },
    suspended: { note: SUSPENDED_NOTE, button: "ぬりえを生成（一時停止中）" },
    ai_key_unavailable: { note: AI_KEY_NOTE, button: "ぬりえを生成（AIの設定が必要）" },
    cost_stopped: { note: COST_NOTE, button: "ぬりえを生成（今月は停止中）" },
    stop_line_below_one_image: { note: LOW_LINE_NOTE, button: "ぬりえを生成（停止中）" },
    external_ai_needed: { note: EXTERNAL_AI_NEEDED_NOTE, button: "ぬりえを生成（許可が必要）" },
    external_ai_reload: { note: EXTERNAL_AI_RELOAD_NOTE, button: "ぬりえを生成（許可が必要）" },
    external_ai_unconfirmed: { note: EXTERNAL_AI_UNCONFIRMED_NOTE, button: "ぬりえを生成（許可が未確認）" },
    consent_required: { note: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE, button: "ぬりえを生成（同意が必要）" },
    error: { note: ERROR_NOTE, button: "ぬりえを生成（準備中）" },
    regenerate: { note: "同じテーマや変更した内容で、別の画像を生成できます。再生成は新しい実行として記録されます。", button: "別のぬりえを生成" },
    submit: { note: "入力と個人情報の確認後に実行できます。生成した画像の内容を必ず確認してください。", button: "ぬりえを生成" },
  },
  illust: {
    busy: { note: BUSY_NOTE, button: "生成結果を確認中…" },
    run_check: { note: RUN_CHECK_NOTE, button: "実行状態の確認が必要です" },
    acceptance_check: { note: IMAGE_ACCEPTANCE_CHECK_NOTE, button: "実行状態の確認が必要です" },
    checking: { note: CHECKING_NOTE, button: CHECKING_BUTTON },
    unavailable: { note: UNAVAILABLE_NOTE, button: "イラストを生成（準備中）" },
    suspended: { note: SUSPENDED_NOTE, button: "イラストを生成（一時停止中）" },
    ai_key_unavailable: { note: AI_KEY_NOTE, button: "イラストを生成（AIの設定が必要）" },
    cost_stopped: { note: COST_NOTE, button: "イラストを生成（今月は停止中）" },
    stop_line_below_one_image: { note: LOW_LINE_NOTE, button: "イラストを生成（停止中）" },
    external_ai_needed: { note: EXTERNAL_AI_NEEDED_NOTE, button: "イラストを生成（許可が必要）" },
    external_ai_reload: { note: EXTERNAL_AI_RELOAD_NOTE, button: "イラストを生成（許可が必要）" },
    external_ai_unconfirmed: { note: EXTERNAL_AI_UNCONFIRMED_NOTE, button: "イラストを生成（許可が未確認）" },
    consent_required: { note: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE, button: "イラストを生成（同意が必要）" },
    error: { note: ERROR_NOTE, button: "イラストを生成（準備中）" },
    regenerate: { note: "再生成は別の実行として記録され、成功時に画像枠を1枚分使います。元の保存画像は実行履歴から確認できます。", button: "別のイラストを生成" },
    submit: { note: "入力と個人情報の確認後に実行できます。成功時に画像枠を1枚分使います。生成した画像は利用前に確認してください。", button: "イラストを生成" },
  },
} as const satisfies Record<ImageFeatureId, Record<ImageGenerationSituation, ImageGenerationGuide>>;

export function imageGenerationGuide(featureId: ImageFeatureId, situation: ImageGenerationSituation): ImageGenerationGuide {
  return generationGuides[featureId][situation];
}
