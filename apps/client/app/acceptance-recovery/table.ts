import type { AiRunFeatureId, TextFeatureId } from "@minori/contracts";

import { TERMS_CONSENT_REQUIRED_CAUSE } from "../consent/required-copy.js";

export type TextRecoveryOperation = "confirm" | "release" | "generate";
export type ImageRecoveryOperation = "recheck_run" | "open_history" | "generate";
export type RecoveryOperation = TextRecoveryOperation | ImageRecoveryOperation;
export type RecoveryFocus = "message" | "generate_heading";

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
export type UnconfirmedReason = RequestRejectionReason | "no_answer";
export type TextRecoverySituation = "unasked" | "confirming" | UnconfirmedReason | "body_lost" | "released";
type SilentSituation = "confirming" | "released";
type TextRecoveryRows = Readonly<Record<SilentSituation, TextRecovery> & Record<Exclude<TextRecoverySituation, SilentSituation>, ShownTextRecovery>>;
export type ImageRecoverySituation = "acceptance_unknown" | "acceptance_conflict" | "run_unread" | "run_unreadable";

export const REQUEST_REJECTION_CAUSES = {
  invalid: "依頼の内容を受け付けられなかったため、",
  conflict: "同じ依頼の受付状態と食い違ったため、",
  not_found: "園が見つからないため、",
  unavailable: "ログイン状態と園を確認できなかったため、",
  consent_required: TERMS_CONSENT_REQUIRED_CAUSE,
} as const satisfies Record<RequestRejectionReason, string>;

const NOT_CONFIRMED = "受付状況を確認できませんでした。";
const ACCEPTANCE_UNKNOWN = "受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。";
const RELEASE_TO_GENERATE_AGAIN = "「受付不明を解除」を押すと、もう一度生成できます。";
const KEEPS_WRITING = "この画面に書いた内容は保持しています。未保存の内容は、再読み込みするかログインが切れると失われます。";

const unconfirmed = (message: string): ShownTextRecovery => ({ message, notes: [KEEPS_WRITING], operations: ["confirm", "release"], focus: "message" });

const textRows = {
  unasked: { message: ACCEPTANCE_UNKNOWN, notes: [KEEPS_WRITING], operations: ["confirm"], focus: null },
  confirming: { message: null, notes: [], operations: [], focus: null },
  conflict: unconfirmed(`${REQUEST_REJECTION_CAUSES.conflict}${NOT_CONFIRMED}${RELEASE_TO_GENERATE_AGAIN}`),
  not_found: unconfirmed(`${REQUEST_REJECTION_CAUSES.not_found}${NOT_CONFIRMED}${RELEASE_TO_GENERATE_AGAIN}`),
  invalid: unconfirmed(`${REQUEST_REJECTION_CAUSES.invalid}${NOT_CONFIRMED}「受付不明を解除」を押し、入力を見直してから、もう一度生成してください。`),
  unavailable: unconfirmed(`${REQUEST_REJECTION_CAUSES.unavailable}${NOT_CONFIRMED}接続を確認して、もう一度「受付状況を確認」を押してください。`),
  consent_required: unconfirmed(`${REQUEST_REJECTION_CAUSES.consent_required}${NOT_CONFIRMED}この画面を閉じずに、ブラウザの別の画面で minori を開いて同意してから、もう一度「受付状況を確認」を押してください。`),
  no_answer: unconfirmed("受付状況をまだ確認できません。時間をおいて、もう一度「受付状況を確認」を押してください。待てないときは「受付不明を解除」を押すと、もう一度生成できます。"),
  body_lost: { message: ACCEPTANCE_UNKNOWN, notes: ["前回の送信本文がこの画面に残っていないため、受付状況を確認できません。"], operations: ["release"], focus: null },
  released: { message: null, notes: [], operations: ["generate"], focus: "generate_heading" },
} as const satisfies TextRecoveryRows;

const imageRows = {
  acceptance_unknown: { message: "もう一度送る前に、AI結果の履歴で、今回の生成が残っていないか確認してください。", operations: ["open_history"] },
  acceptance_conflict: { message: "実行の受付を確認できませんでした。AI結果の履歴を確認してください。", operations: ["open_history", "generate"] },
  run_unread: { message: "同じ入力を再送せず、状態やAI結果の履歴を確認してください。", operations: ["recheck_run", "open_history"] },
  run_unreadable: { message: null, operations: ["open_history", "generate"] },
} as const satisfies Record<ImageRecoverySituation, ImageRecovery>;

export type RefusedRunReason = "forbidden" | "not_found";
type RefusedRunException =
  | Readonly<{ instead: "return_to_input"; because: "input_outlives_the_run" }>
  | Readonly<{ instead: "start_new"; because: "input_outlives_the_run" }>
  | Readonly<{ instead: "recheck_run"; because: "api_answers_passing_failures_with_403"; until: "HIRANO-972" }>;
type RefusedRunHandling = "erase_and_close" | RefusedRunException;

type RefusedRuns = Readonly<Record<RefusedRunReason, RefusedRunHandling>>;
export type AcceptanceRecoveryPolicy =
  | Readonly<{ kind: "confirm_then_release"; rows: TextRecoveryRows; refusedRun: RefusedRuns }>
  | Readonly<{ kind: "exception"; without: readonly RecoveryOperation[]; because: "resending_may_bill_an_image_twice"; rows: Readonly<Record<ImageRecoverySituation, ImageRecovery>>; refusedRun: RefusedRuns }>;
type PolicyOf<Kind extends AcceptanceRecoveryPolicy["kind"]> = Extract<AcceptanceRecoveryPolicy, { readonly kind: Kind }>;

const standard = { kind: "confirm_then_release", rows: textRows, refusedRun: { forbidden: "erase_and_close", not_found: "erase_and_close" } } as const satisfies AcceptanceRecoveryPolicy;
const image = {
  kind: "exception",
  without: ["confirm", "release"],
  because: "resending_may_bill_an_image_twice",
  rows: imageRows,
  refusedRun: {
    forbidden: { instead: "recheck_run", because: "api_answers_passing_failures_with_403", until: "HIRANO-972" },
    not_found: { instead: "start_new", because: "input_outlives_the_run" },
  },
} as const satisfies AcceptanceRecoveryPolicy;

type ImageFeatureId = Exclude<AiRunFeatureId, TextFeatureId>;
type Policies = Readonly<Record<TextFeatureId, PolicyOf<"confirm_then_release">> & Record<ImageFeatureId, PolicyOf<"exception">>>;

export const ACCEPTANCE_RECOVERY: Policies = {
  mail: { ...standard, refusedRun: { ...standard.refusedRun, not_found: { instead: "return_to_input", because: "input_outlives_the_run" } } },
  seisaku: standard,
  youroku: standard,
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
  return ACCEPTANCE_RECOVERY[featureId].rows[situation];
}

export function refusedRunHandling(featureId: AiRunFeatureId, reason: RefusedRunReason): "erase_and_close" | RefusedRunException["instead"] {
  const handling = ACCEPTANCE_RECOVERY[featureId].refusedRun[reason];
  return handling === "erase_and_close" ? handling : handling.instead;
}
