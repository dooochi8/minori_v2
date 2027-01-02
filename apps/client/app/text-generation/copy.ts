import { AI_FEATURE_SUSPENDED_MESSAGE, ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE } from "@minori/contracts";

import { REQUEST_REJECTION_CAUSES, type RequestRejectionReason } from "../acceptance-recovery/table.js";
import { TERMS_CONSENT_RELOAD_STEP, TERMS_CONSENT_REQUIRED_COPY, TERMS_CONSENT_REQUIRED_RELOAD_COPY, TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import type { TextFeatureAvailability } from "./client.js";
import type { TextRequestRejection } from "./hooks";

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
  search_cost_stopped: {
    heading: "園の利用額が、止める額に達しています",
    blocked: ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE,
    lead: "現在は生成を開始できません。",
    note: ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE,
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

export const TEXT_RETRY_STORAGE_BLOCKED = "受付情報を消去できないため、再試行を停止しています。";

const requestRejectionNextSteps = {
  invalid: "入力を見直して、もう一度生成してください。",
  conflict: "もう一度生成してください。",
  not_found: "園を確認して、もう一度生成してください。",
  unavailable: "接続を確認して、もう一度生成してください。",
  consent_required: `${TERMS_CONSENT_RELOAD_STEP}もう一度生成してください。`,
} as const satisfies Record<RequestRejectionReason, string>;

interface TextRequestRejectionCopy {
  readonly title: string;
  readonly message: string;
}

export function textRequestRejectionNotice(rejection: TextRequestRejection): TextRequestRejectionCopy {
  const next = rejection.retry === "explicit" ? requestRejectionNextSteps[rejection.reason] : TEXT_RETRY_STORAGE_BLOCKED;
  return { title: "生成の依頼は受け付けられませんでした", message: `${REQUEST_REJECTION_CAUSES[rejection.reason]}生成していません。入力はそのまま残っています。${next}` };
}
