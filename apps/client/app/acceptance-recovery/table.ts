import type { AiRunFeatureId, TextFeatureId } from "@minori/contracts";

import { TERMS_CONSENT_REQUIRED_CAUSE } from "../consent/required-copy.js";
import type { ReplayRefusal, TextAcceptanceRejection } from "../organization-http.js";

export type TextRecoveryOperation = "confirm" | "release" | "generate";
export type ImageRecoveryOperation = "recheck_run" | "open_history" | "generate";
export type RecoveryFocus = "message" | "notice" | "generate_heading";

export interface TextRecovery {
  readonly message: string | null;
  readonly notes: readonly string[];
  readonly operations: readonly TextRecoveryOperation[];
  readonly focus: RecoveryFocus | null;
}

interface ShownTextRecovery extends TextRecovery {
  readonly message: string;
}

export interface ImageRecovery {
  readonly message: string | null;
  readonly operations: readonly ImageRecoveryOperation[];
}

export type RequestRejectionReason = "conflict" | "not_found" | "invalid" | "unavailable" | "consent_required";
export type UnknownAcceptanceSituation = "unasked" | RequestRejectionReason | ReplayRefusal | "no_answer" | "body_lost";
type SilentSituation = "confirming" | "released";
export type TextRecoverySituation = UnknownAcceptanceSituation | SilentSituation;
type TextRecoveryRows = Readonly<Record<SilentSituation, TextRecovery> & Record<UnknownAcceptanceSituation, ShownTextRecovery>>;
export type ImageRecoverySituation = "acceptance_unknown" | "acceptance_conflict" | "regeneration_conflict" | "run_unread" | "run_unreadable";

export interface TextAcceptanceUnknown {
  readonly kind: "acceptance_unknown";
  readonly situation: UnknownAcceptanceSituation;
}

export const REQUEST_REJECTION_CAUSES = {
  invalid: "依頼の内容を受け付けられなかったため、",
  conflict: "同じ依頼の受付状態と食い違ったため、",
  not_found: "園が見つからないため、",
  unavailable: "ログイン状態と園を確認できなかったため、",
  consent_required: TERMS_CONSENT_REQUIRED_CAUSE,
} as const satisfies Record<RequestRejectionReason, string>;

export function isRequestRejectionReason(reason: string): reason is RequestRejectionReason {
  return Object.hasOwn(REQUEST_REJECTION_CAUSES, reason);
}

export const REPLAY_REFUSAL_CAUSES = {
  external_ai_consent_required: "外部のAI事業者へ送る許可がないため、",
} as const satisfies Record<ReplayRefusal, string>;

export function isReplayRefusal(reason: TextAcceptanceRejection): reason is ReplayRefusal {
  return Object.hasOwn(REPLAY_REFUSAL_CAUSES, reason);
}

const NOT_CONFIRMED = "受付状況を確認できませんでした。";
const ACCEPTANCE_UNKNOWN = "受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。";
const RELEASE_TO_GENERATE_AGAIN = "「受付不明を解除」を押すと、もう一度生成できます。";
const KEEPS_WRITING = "この画面に書いた内容は保持しています。未保存の内容は、再読み込みするかログインが切れると失われます。";

const unconfirmed = (message: string): ShownTextRecovery => ({ message, notes: [KEEPS_WRITING], operations: ["confirm", "release"], focus: "message" });

const TEXT_ROWS = {
  unasked: { message: ACCEPTANCE_UNKNOWN, notes: [KEEPS_WRITING], operations: ["confirm"], focus: null },
  confirming: { message: null, notes: [], operations: [], focus: null },
  conflict: unconfirmed(`${REQUEST_REJECTION_CAUSES.conflict}${NOT_CONFIRMED}${RELEASE_TO_GENERATE_AGAIN}`),
  not_found: unconfirmed(`${REQUEST_REJECTION_CAUSES.not_found}${NOT_CONFIRMED}${RELEASE_TO_GENERATE_AGAIN}`),
  invalid: unconfirmed(`${REQUEST_REJECTION_CAUSES.invalid}${NOT_CONFIRMED}「受付不明を解除」を押し、入力を見直してから、もう一度生成してください。`),
  unavailable: unconfirmed(`${REQUEST_REJECTION_CAUSES.unavailable}${NOT_CONFIRMED}接続を確認して、もう一度「受付状況を確認」を押してください。`),
  consent_required: unconfirmed(`${REQUEST_REJECTION_CAUSES.consent_required}${NOT_CONFIRMED}この画面を閉じずに、ブラウザの別の画面で minori を開いて同意してから、もう一度「受付状況を確認」を押してください。`),
  external_ai_consent_required: unconfirmed(`${REPLAY_REFUSAL_CAUSES.external_ai_consent_required}${NOT_CONFIRMED}この画面を閉じずに、ブラウザの別の画面で minori の作成画面を開いて許可してから、もう一度「受付状況を確認」を押してください。`),
  no_answer: unconfirmed("受付状況をまだ確認できません。時間をおいて、もう一度「受付状況を確認」を押してください。待てないときは「受付不明を解除」を押すと、もう一度生成できます。"),
  body_lost: {
    message: ACCEPTANCE_UNKNOWN,
    notes: ["前回の送信本文がこの画面に残っていないため、受付状況を確認できません。AI結果の履歴に今回の生成がないか確かめてから、解除してください。"],
    operations: ["release"],
    focus: null,
  },
  released: { message: null, notes: [], operations: ["generate"], focus: "generate_heading" },
} as const satisfies TextRecoveryRows;

const IMAGE_ROWS = {
  acceptance_unknown: { message: "もう一度送る前に、AI結果の履歴で、今回の生成が残っていないか確認してください。", operations: ["open_history"] },
  acceptance_conflict: { message: "実行の受付を確認できませんでした。AI結果の履歴を確認してください。", operations: ["open_history", "generate"] },
  regeneration_conflict: { message: "実行の受付を確認できませんでした。元の実行状態を再確認してから、再生成してください。入力内容は保持しています。", operations: ["recheck_run", "open_history"] },
  run_unread: { message: "同じ入力を再送せず、状態やAI結果の履歴を確認してください。", operations: ["recheck_run", "open_history"] },
  run_unreadable: { message: null, operations: ["open_history", "generate"] },
} as const satisfies Record<ImageRecoverySituation, ImageRecovery>;

export const IMAGE_ACCEPTANCE_CHECK_NOTE = "生成を受け付けたか確認できません。もう一度送る前に、「AI結果の履歴を開く」から、今回の生成が履歴に残っていないか確認してください。履歴へ移ると、入力した内容は消えます。";

export type RefusedRunReason = "forbidden" | "not_found";
type PassingFailureException<Instead extends string> = Readonly<{ instead: Instead; because: "api_answers_passing_failures_with_403"; until: "HIRANO-972" }>;
type KeptInputException<Instead extends string> = Readonly<{ instead: Instead; because: "input_outlives_the_run" }>;
type TextRefusedRun = "erase_and_close" | PassingFailureException<"close_keeping_input"> | KeptInputException<"return_to_input">;
type ImageRefusedRun = PassingFailureException<"recheck_run"> | KeptInputException<"start_new">;
type HandlingOf<Refused> = Refused extends { readonly instead: infer Instead } ? Instead : Refused;
export type TextRefusedRunHandling = HandlingOf<TextRefusedRun>;
export type ImageRefusedRunHandling = HandlingOf<ImageRefusedRun>;

export const REFUSED_RUN_GUIDES = {
  erase_and_close: { message: "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。", button: "新しく入力する", checksHistory: false },
  close_keeping_input: { message: "この園・本人で実行結果を確認できません。入力した内容は保持しています。もう一度生成する前に、AI結果の履歴で、今回の生成が残っていないか確認してください。", button: "入力に戻る", checksHistory: true },
  return_to_input: { message: null, button: "新しく生成する", checksHistory: false },
} as const satisfies Record<TextRefusedRunHandling, { readonly message: string | null; readonly button: string; readonly checksHistory: boolean }>;

interface TextRecoveryPolicy {
  readonly kind: "confirm_then_release";
  readonly unaskedFocus?: Readonly<{ instead: "notice"; because: "notice_announces_every_ending" }>;
  readonly refusedRun: Readonly<Record<RefusedRunReason, TextRefusedRun>>;
}

interface ImageRecoveryPolicy {
  readonly kind: "check_history_instead";
  readonly because: "resending_may_bill_an_image_twice";
  readonly refusedRun: Readonly<Record<RefusedRunReason, ImageRefusedRun>>;
}

const standard: TextRecoveryPolicy = { kind: "confirm_then_release", refusedRun: { forbidden: "erase_and_close", not_found: "erase_and_close" } };
const image: ImageRecoveryPolicy = {
  kind: "check_history_instead",
  because: "resending_may_bill_an_image_twice",
  refusedRun: {
    forbidden: { instead: "recheck_run", because: "api_answers_passing_failures_with_403", until: "HIRANO-972" },
    not_found: { instead: "start_new", because: "input_outlives_the_run" },
  },
};

type ImageFeatureId = Exclude<AiRunFeatureId, TextFeatureId>;

export const ACCEPTANCE_RECOVERY: Readonly<Record<TextFeatureId, TextRecoveryPolicy> & Record<ImageFeatureId, ImageRecoveryPolicy>> = {
  mail: {
    ...standard,
    unaskedFocus: { instead: "notice", because: "notice_announces_every_ending" },
    refusedRun: { ...standard.refusedRun, not_found: { instead: "return_to_input", because: "input_outlives_the_run" } },
  },
  seisaku: standard,
  youroku: {
    ...standard,
    refusedRun: { ...standard.refusedRun, forbidden: { instead: "close_keeping_input", because: "api_answers_passing_failures_with_403", until: "HIRANO-972" } },
  },
  kotoba: standard,
  otayori: standard,
  denwa: standard,
  hiyari: standard,
  asobi: standard,
  hattatsu: standard,
  geki: standard,
  ehon: standard,
  nurie: image,
  illust: image,
};

export function textRecovery<Situation extends TextRecoverySituation>(featureId: TextFeatureId, situation: Situation): TextRecoveryRows[Situation] {
  const rows: TextRecoveryRows = TEXT_ROWS;
  const row = rows[situation];
  const { unaskedFocus } = ACCEPTANCE_RECOVERY[featureId];
  return situation === "unasked" && unaskedFocus !== undefined ? { ...row, focus: unaskedFocus.instead } : row;
}

export function textUnknownMessage(featureId: TextFeatureId, { situation }: TextAcceptanceUnknown): string {
  return textRecovery(featureId, situation).message;
}

export function imageRecovery(situation: ImageRecoverySituation): ImageRecovery {
  return IMAGE_ROWS[situation];
}

export function textRefusedRun(featureId: TextFeatureId, reason: string): TextRefusedRunHandling | null {
  if (reason !== "forbidden" && reason !== "not_found") return null;
  const handling = ACCEPTANCE_RECOVERY[featureId].refusedRun[reason];
  return handling === "erase_and_close" ? handling : handling.instead;
}

export function imageRefusedRun(featureId: ImageFeatureId, reason: RefusedRunReason): ImageRefusedRunHandling {
  return ACCEPTANCE_RECOVERY[featureId].refusedRun[reason].instead;
}
