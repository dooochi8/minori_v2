import type { AiKeyErrorCode, AiKeyFailureKind, AiKeyProvider, AiKeyStatus, ShownAiKeyFailureKind, ShownAiKeyStatus } from "@minori/contracts";

import { newerReleaseStep } from "../newer-release.js";
import { ROLE_LABELS } from "../role-labels.js";

export const AI_KEY_SETTINGS_ID = "ai-keys";
export const AI_KEY_SETTINGS_PATH = `/settings#${AI_KEY_SETTINGS_ID}`;
export const AI_KEY_SETTINGS_LINK = "AIの設定を開く";

export const AI_KEY_PROVIDER_NAMES = { anthropic: "Claude", google: "Gemini" } as const satisfies Record<AiKeyProvider, string>;

export const AI_KEY_STATUS_LABELS = {
  unregistered: "未登録",
  usable: "使えます",
  needs_check: "要確認",
  unknown: "表示できません",
} as const satisfies Record<ShownAiKeyStatus, string>;

export type AiKeySettingsPlace = "web" | "app";

interface AiKeyPlaceCopy {
  readonly purpose: string;
  readonly registrationNote: string | null;
  readonly rejectedNext: string;
  readonly registerAgain: string | null;
  readonly personalContract: string;
}

export const AI_KEY_PLACE_COPY = {
  web: {
    purpose: "のキーを登録します。",
    registrationNote: null,
    rejectedNext: "確かめ直すか、新しいキーに差し替えてください。",
    registerAgain: null,
    personalContract: "キーが登録した人の個人の契約なら、その人が園を離れる前に差し替えてください。",
  },
  app: {
    purpose: "のキーの状態です。",
    registrationNote: "このアプリでは、キーの登録と差し替えはできません。ブラウザでminoriを開き、設定の画面から行ってください。",
    rejectedNext: "確かめ直すか、ブラウザで新しいキーに差し替えてください。",
    registerAgain: "登録し直すには、ブラウザでminoriを開きます。",
    personalContract: "キーが登録した人の個人の契約なら、その人が園を離れる前に、ブラウザで差し替えてください。",
  },
} as const satisfies Record<AiKeySettingsPlace, AiKeyPlaceCopy>;

function aiKeyNewerReleaseNote(place: AiKeySettingsPlace): string {
  return `${newerReleaseStep(place === "app")}、表示できることがあります。`;
}

export function aiKeyUnknownStatusNote(place: AiKeySettingsPlace): string {
  return `この画面では、キーの状態を表示できません。${aiKeyNewerReleaseNote(place)}`;
}

export const AI_KEY_CONFIRMED_SCOPE = "確かめたのは、キーでモデルの一覧を取れることだけです。支払いの状態と生成の権限は、生成したときに分かります。";

const PERMISSION_MISSING = { cause: "このキーでは使えないモデルがあります。", next: "AI事業者の画面で、キーの権限を確かめてください。" };

const FAILURE_NOTES = {
  permission_denied: PERMISSION_MISSING,
  model_unavailable: PERMISSION_MISSING,
  billing_blocked: { cause: "支払いか利用額の上限の理由で、AI事業者が生成を断りました。", next: "AI事業者の画面で、支払い方法と上限を確かめてください。" },
} as const satisfies Record<Exclude<AiKeyFailureKind, "key_rejected">, Readonly<{ cause: string; next: string }>>;

function failureCauseAndNext(kind: ShownAiKeyFailureKind, place: AiKeySettingsPlace): Readonly<{ cause: string; next: string }> {
  if (kind === "key_rejected") return { cause: "AI事業者がこのキーを受け付けませんでした。", next: AI_KEY_PLACE_COPY[place].rejectedNext };
  if (kind === "unknown") return { cause: "この画面では、失敗の理由を表示できません。", next: aiKeyNewerReleaseNote(place) };
  return FAILURE_NOTES[kind];
}

export function aiKeyFailureNote(kind: ShownAiKeyFailureKind, status: AiKeyStatus, place: AiKeySettingsPlace): string {
  const { cause, next } = failureCauseAndNext(kind, place);
  if (status === "needs_check") return `${cause}${next}`;
  const current = kind === "key_rejected" ? "その後、使える状態に戻っています。" : next;
  return `${cause}${current}この知らせは、次に生成できるまで残ります。`;
}

interface AiKeyGuideLink {
  readonly label: string;
  readonly href: string;
}

export const AI_KEY_GUIDE_LINKS = {
  anthropic: [
    { label: "Claudeのキーを作る（Claude Console）", href: "https://platform.claude.com/keys/api-keys" },
    { label: "Claudeの利用額の上限を決める", href: "https://platform.claude.com/spending/spend-limits" },
    { label: "Claudeの料金", href: "https://platform.claude.com/docs/ja/about-claude/pricing" },
  ],
  google: [
    { label: "Geminiのキーの作り方", href: "https://ai.google.dev/gemini-api/docs/api-key?hl=ja" },
    { label: "Geminiの請求先と利用額の上限", href: "https://ai.google.dev/gemini-api/docs/billing?hl=ja" },
    { label: "Geminiの料金", href: "https://ai.google.dev/gemini-api/docs/pricing?hl=ja" },
  ],
} as const satisfies Record<AiKeyProvider, readonly AiKeyGuideLink[]>;

export type AiKeyFailureReason = Exclude<AiKeyErrorCode, "VERIFIED_SESSION_REQUIRED"> | "OUTCOME_UNKNOWN";

const TRY_LATER = "しばらくしてから、もう一度お試しください。";
const UNAVAILABLE = `いまはAPIキーの設定を変更できません。${TRY_LATER}`;

export const AI_KEY_FAILURE_MESSAGES = {
  INVALID_REQUEST: "入力内容を確かめてください。",
  AI_KEY_FORMAT_INVALID: "APIキーの形を確かめてください。途中に空白や全角の文字があると登録できません。",
  AI_KEY_PAID_CONFIRMATION_REQUIRED: "請求先を設定した有料のキーであることを確かめて、チェックを入れてください。",
  UNTRUSTED_ORIGIN: UNAVAILABLE,
  REAUTHENTICATION_FAILED: "minoriのパスワードが違います。もう一度入力してください。",
  AI_KEY_OWNER_REQUIRED: `APIキーを変更できるのは${ROLE_LABELS.owner}だけです。`,
  AI_KEY_PROVIDER_NOT_FOUND: UNAVAILABLE,
  ORGANIZATION_NOT_FOUND: "この園の設定を開けません。園への所属を確かめてください。",
  AI_KEY_CHANGED: "このキーの登録か状態が、画面を開いた後に変わっていました。いまの内容を確かめてから、もう一度お試しください。",
  AI_KEY_REJECTED: "AI事業者がこのキーを受け付けませんでした。登録は変わっていません。キーを確かめて、もう一度貼り付けてください。",
  REAUTHENTICATION_LIMITED: `パスワードを続けて間違えたため、いまは操作できません。${TRY_LATER}`,
  AI_KEY_CONFIRMATION_LIMITED: `キーを確かめられる回数の上限に達しました。${TRY_LATER}`,
  AI_KEY_UNCONFIRMED: `いまはAI事業者に確かめられませんでした。登録は変わっていません。${TRY_LATER}`,
  REAUTHENTICATION_UNAVAILABLE: `いまはパスワードを確かめられません。${TRY_LATER}`,
  AI_KEY_REGISTRATION_CLOSED: "いまはAPIキーの登録を受け付けていません。",
  AI_KEY_UNAVAILABLE: UNAVAILABLE,
  OUTCOME_UNKNOWN: "通信が途切れ、変更できたか分かりません。いまの状態と日時を見て、変更できたか確かめてください。",
} as const satisfies Record<AiKeyFailureReason, string>;
