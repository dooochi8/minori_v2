import { AI_KEY_SETTINGS_LINK, AI_KEY_SETTINGS_PATH } from "../ai-keys/copy.js";
import type { GenerationBlock } from "../garden-model.js";
import { ROLE_LABELS } from "../role-labels.js";
import { COST_LINE_MAX_LABEL, COST_LINES_LINK, COST_LINES_PATH } from "../usage/cost-lines-copy.js";

interface GenerationBlockCopy {
  readonly title: string;
  readonly message: string;
  readonly stillBlocked: string;
  readonly cleared: string;
}

const INPUT_STILL_OPEN = "入力と確認までは進められます。";
const KEY_TITLE = "園のAIの設定が必要です。";
const KEY_STILL_BLOCKED = "いま確かめましたが、まだ設定が済んでいません。";
const COST_TITLE = "今月は画像を作れません。";
const COST_REASON = "園の今月の利用額（見積もり）が、止める額に達したか、次の1枚で超えます。";
const COST_REOPENS = `来月1日（日本時間）に、また作れるようになります。検索しない文章のAppは使えます。${INPUT_STILL_OPEN}`;
const COST_STILL_BLOCKED = "いま確かめましたが、まだ止まっています。";
const KEY_CLEARED = "園のAIの設定を確認できました。入力はそのまま続けられます。";
const COST_CLEARED = "画像の停止が解けました。入力はそのまま続けられます。";
const SEARCH_COST_TITLE = "いまは絵本を探せません。";
const SEARCH_COST_REASON = "園の今月の利用額（見積もり）が、止める額に達したか、次の1回で超えます。";
const SEARCH_COST_RESETS = `利用額は、来月1日（日本時間）に0円から数え直します。検索しない文章のAppは使えます。${INPUT_STILL_OPEN}`;
const SEARCH_COST_CLEARED = "絵本ソムリエの停止が解けました。入力はそのまま続けられます。";
const LOW_LINE_TITLE = "いまの額の設定では、画像を作れません。";
const LOW_LINE_REASON = "止める額が、画像1枚分の見積もりより低くなっています。";
const LOW_LINE_REST = `検索しない文章のAppは使えます。${INPUT_STILL_OPEN}`;

export const generationBlockCopy = {
  ai_key_unavailable: {
    owner: { title: KEY_TITLE, message: `このAppで使うAPIキーが未登録か要確認のため、いまは生成できません。${INPUT_STILL_OPEN}`, stillBlocked: KEY_STILL_BLOCKED, cleared: KEY_CLEARED },
    staff: { title: KEY_TITLE, message: `いまは生成できません。${ROLE_LABELS.owner}に「設定の画面で、AIのAPIキーを確かめてほしい」と伝えてください。${INPUT_STILL_OPEN}`, stillBlocked: KEY_STILL_BLOCKED, cleared: KEY_CLEARED },
  },
  cost_stopped: {
    owner: { title: COST_TITLE, message: `${COST_REASON}止める額（${COST_LINE_MAX_LABEL}まで）を上げて、次の1枚が収まれば、すぐにまた作れます。上げなくても、${COST_REOPENS}`, stillBlocked: COST_STILL_BLOCKED, cleared: COST_CLEARED },
    staff: { title: COST_TITLE, message: `${COST_REASON}急ぐときは${ROLE_LABELS.owner}に相談してください。${COST_REOPENS}`, stillBlocked: COST_STILL_BLOCKED, cleared: COST_CLEARED },
  },
  stop_line_below_one_image: {
    owner: { title: LOW_LINE_TITLE, message: `${LOW_LINE_REASON}画像を使うときは、止める額を上げてください。${LOW_LINE_REST}`, stillBlocked: COST_STILL_BLOCKED, cleared: COST_CLEARED },
    staff: { title: LOW_LINE_TITLE, message: `${LOW_LINE_REASON}画像を使いたいときは${ROLE_LABELS.owner}に相談してください。${LOW_LINE_REST}`, stillBlocked: COST_STILL_BLOCKED, cleared: COST_CLEARED },
  },
  search_cost_stopped: {
    owner: { title: SEARCH_COST_TITLE, message: `${SEARCH_COST_REASON}止める額（${COST_LINE_MAX_LABEL}まで）を上げて、次の1回が収まれば、すぐにまた使えます。${SEARCH_COST_RESETS}`, stillBlocked: COST_STILL_BLOCKED, cleared: SEARCH_COST_CLEARED },
    staff: { title: SEARCH_COST_TITLE, message: `${SEARCH_COST_REASON}急ぐときは${ROLE_LABELS.owner}に相談してください。${SEARCH_COST_RESETS}`, stillBlocked: COST_STILL_BLOCKED, cleared: SEARCH_COST_CLEARED },
  },
} as const satisfies Record<GenerationBlock["stop"], Record<GenerationBlock["reader"], GenerationBlockCopy>>;

const OWNER_LINKS = {
  ai_key_unavailable: { label: AI_KEY_SETTINGS_LINK, path: AI_KEY_SETTINGS_PATH },
  cost_stopped: { label: COST_LINES_LINK, path: COST_LINES_PATH },
  stop_line_below_one_image: { label: COST_LINES_LINK, path: COST_LINES_PATH },
  search_cost_stopped: { label: COST_LINES_LINK, path: COST_LINES_PATH },
} as const satisfies Record<GenerationBlock["stop"], { readonly label: string; readonly path: string }>;

export function generationBlockLink({ stop, reader }: GenerationBlock): (typeof OWNER_LINKS)[GenerationBlock["stop"]] | null {
  return reader === "owner" ? OWNER_LINKS[stop] : null;
}

export const GENERATION_RECHECK_BUTTON = { idle: "もう一度確かめる", checking: "確かめています…" } as const;
export const GENERATION_RECHECK_KEPT = "いまの設定を取得できませんでした。もう一度お試しください。";
