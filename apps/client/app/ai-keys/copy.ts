import type { AiKeyErrorCode, AiKeyFailureKind, AiKeyProvider, AiKeyStatus, ManagedAiKey } from "@minori/contracts";

import type { AiKeyBlock, GardenRecheck } from "../garden-model.js";
import { ROLE_LABELS } from "../role-labels.js";

export const AI_KEY_SETTINGS_ID = "ai-keys";
export const AI_KEY_SETTINGS_PATH = `/settings#${AI_KEY_SETTINGS_ID}`;
export const AI_KEY_SETTINGS_LINK = "AIの設定を開く";

export const AI_KEY_PROVIDER_NAMES = { anthropic: "Claude", google: "Gemini" } as const satisfies Record<AiKeyProvider, string>;

interface AiKeyBlockCopy {
  readonly title: string;
  readonly message: string;
  readonly link: string | null;
}

const INPUT_STILL_OPEN = "入力と確認までは進められます。";

export const aiKeyBlockCopy = {
  register: {
    title: "園のAIの設定が必要です。",
    message: `このAppで使うAPIキーが未登録か要確認のため、いまは生成できません。${INPUT_STILL_OPEN}`,
    link: AI_KEY_SETTINGS_LINK,
  },
  ask_owner: {
    title: "園のAIの設定が必要です。",
    message: `いまは生成できません。${ROLE_LABELS.owner}に「設定の画面で、AIのAPIキーを確かめてほしい」と伝えてください。${INPUT_STILL_OPEN}`,
    link: null,
  },
} as const satisfies Record<AiKeyBlock, AiKeyBlockCopy>;

export const AI_KEY_RECHECK_BUTTON = { idle: "もう一度確かめる", checking: "確かめています…" } as const;
export const AI_KEY_RECHECK_NOTES = {
  updated: "いま確かめましたが、まだ設定が済んでいません。",
  kept: "いまの設定を取得できませんでした。通信を確かめて、もう一度お試しください。",
} as const satisfies Record<GardenRecheck, string>;
export const AI_KEY_BLOCK_CLEARED = "園のAIの設定を確認できました。入力はそのまま続けられます。";

export const AI_KEY_STATUS_LABELS = {
  unregistered: "未登録",
  usable: "使えます",
  needs_check: "要確認",
} as const satisfies Record<ManagedAiKey["status"], string>;

export const AI_KEY_CONFIRMED_SCOPE = "確かめたのは、キーでモデルの一覧を取れることだけです。支払いの状態と生成の権限は、生成したときに分かります。";

const PERMISSION_MISSING = { cause: "このキーでは使えないモデルがあります。", next: "AI事業者の画面で、キーの権限を確かめてください。" };

const FAILURE_NOTES = {
  key_rejected: { cause: "AI事業者がこのキーを受け付けませんでした。", next: "確かめ直すか、新しいキーに差し替えてください。" },
  permission_denied: PERMISSION_MISSING,
  model_unavailable: PERMISSION_MISSING,
  billing_blocked: { cause: "支払いか利用額の上限の理由で、AI事業者が生成を断りました。", next: "AI事業者の画面で、支払い方法と上限を確かめてください。" },
} as const satisfies Record<AiKeyFailureKind, Readonly<{ cause: string; next: string }>>;

export function aiKeyFailureNote(kind: AiKeyFailureKind, status: AiKeyStatus): string {
  const { cause, next } = FAILURE_NOTES[kind];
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
  OUTCOME_UNKNOWN: "通信が途切れ、変更できたか分かりません。登録した日時を見て、いまの内容を確かめてください。",
} as const satisfies Record<AiKeyFailureReason, string>;
