import type { ImageAvailability, ImageFeatureId } from "./model";

export type ImageAvailabilityNoticeKind = Exclude<ImageAvailability, "available" | "loading">;

export type ImageAvailabilityNoticeCopy =
  | Readonly<{ layout: "message"; title: string; message: string }>
  | Readonly<{ layout: "retry"; title: string; retryButton: string }>;

const RETRY_AVAILABILITY_BUTTON = "利用状態を再確認";

const availabilityNotices = {
  nurie: {
    unavailable: { layout: "message", title: "ぬりえはまだ生成できません。", message: "入力と確認までは進められます。" },
    error: { layout: "retry", title: "生成できるか確認できません。", retryButton: RETRY_AVAILABILITY_BUTTON },
    retrying: { layout: "retry", title: "生成できるか確認しています…", retryButton: RETRY_AVAILABILITY_BUTTON },
  },
  illust: {
    unavailable: { layout: "message", title: "イラストはまだ生成できません。", message: "入力と確認までは進められます。" },
    error: { layout: "retry", title: "生成できるか確認できません。", retryButton: RETRY_AVAILABILITY_BUTTON },
    retrying: { layout: "retry", title: "生成できるか確認しています…", retryButton: RETRY_AVAILABILITY_BUTTON },
  },
} as const satisfies Record<ImageFeatureId, Record<ImageAvailabilityNoticeKind, ImageAvailabilityNoticeCopy>>;

export function imageAvailabilityNotice(featureId: ImageFeatureId, availability: ImageAvailability): ImageAvailabilityNoticeCopy | null {
  switch (availability) {
    case "available":
    case "loading":
      return null;
    case "unavailable":
    case "error":
    case "retrying":
      return availabilityNotices[featureId][availability];
  }
}

export type ImageGenerationSituation = "busy" | "run_check" | "checking" | "unavailable" | "error" | "regenerate" | "submit";

export function imageGenerationSituation(state: Readonly<{ busy: boolean; runCheck: boolean; availability: ImageAvailability; canRegenerate: boolean }>): ImageGenerationSituation {
  if (state.busy) return "busy";
  if (state.runCheck) return "run_check";
  switch (state.availability) {
    case "loading":
    case "retrying":
      return "checking";
    case "unavailable":
    case "error":
      return state.availability;
    case "available":
      return state.canRegenerate ? "regenerate" : "submit";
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
const ERROR_NOTE = "生成できるか確認できません。上の「利用状態を再確認」から確かめてください。";

const generationGuides = {
  nurie: {
    busy: { note: BUSY_NOTE, button: "生成しています…" },
    run_check: { note: "下の「状態を再確認」で元の実行を確認してから、再生成してください。入力内容は保持しています。", button: "状態の再確認が必要です" },
    checking: { note: CHECKING_NOTE, button: CHECKING_BUTTON },
    unavailable: { note: UNAVAILABLE_NOTE, button: "ぬりえを生成（準備中）" },
    error: { note: ERROR_NOTE, button: "ぬりえを生成（準備中）" },
    regenerate: { note: "同じテーマや変更した内容で、別の画像を生成できます。再生成は新しい実行として記録されます。", button: "別のぬりえを生成" },
    submit: { note: "入力と個人情報の確認後に実行できます。生成した画像の内容を必ず確認してください。", button: "ぬりえを生成" },
  },
  illust: {
    busy: { note: BUSY_NOTE, button: "生成結果を確認中…" },
    run_check: { note: "同じ入力を再送せず、状態やAI結果の履歴を確認してください。入力内容は保持しています。", button: "実行状態の確認が必要です" },
    checking: { note: CHECKING_NOTE, button: CHECKING_BUTTON },
    unavailable: { note: UNAVAILABLE_NOTE, button: "イラストを生成（準備中）" },
    error: { note: ERROR_NOTE, button: "イラストを生成（準備中）" },
    regenerate: { note: "再生成は別の実行として記録され、成功時に画像枠を1枚分使います。元の保存画像は実行履歴から確認できます。", button: "別のイラストを生成" },
    submit: { note: "入力と個人情報の確認後に実行できます。成功時に画像枠を1枚分使います。生成した画像は利用前に確認してください。", button: "イラストを生成" },
  },
} as const satisfies Record<ImageFeatureId, Record<ImageGenerationSituation, ImageGenerationGuide>>;

export function imageGenerationGuide(featureId: ImageFeatureId, situation: ImageGenerationSituation): ImageGenerationGuide {
  return generationGuides[featureId][situation];
}
