import assert from "node:assert/strict";

import { CONSENT_REQUIRED_CODE, EXTERNAL_AI_CONSENT_REQUIRED_CODE, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE } from "../../packages/contracts/dist/index.js";
import { json } from "./text-app-server.mjs";

export const KEEPS_WRITING = "この画面に書いた内容は保持しています。未保存の内容は、再読み込みするかログインが切れると失われます。";
export const isRunPost = ({ method, path }) => method === "POST" && /ai-runs$|regenerations$/u.test(path);
const answerToRunPost = (answer) => (request) => isRunPost(request) ? answer() : undefined;
const cutOff = () => { throw new TypeError("network"); };
const WAIT_OR_RELEASE = "待てないときは「受付不明を解除」を押すと、もう一度生成できます。";

export const UNCONFIRMED = {
  "受付状態の食い違い（409）": {
    situation: "conflict",
    answer: answerToRunPost(() => json({ code: "IDEMPOTENCY_CONFLICT", message: "同じキーで別の入力は受付できません。" }, 409)),
    next: "「受付不明を解除」を押すと、もう一度生成できます。",
  },
  "内容の誤り（400）": {
    situation: "invalid",
    answer: answerToRunPost(() => json({ code: "INVALID_REQUEST", message: "入力内容を確認してください。" }, 400)),
    next: "「受付不明を解除」を押し、入力を見直してから、もう一度生成してください。",
  },
  "通信の失敗": {
    situation: "unavailable",
    answer: ({ method, path }) => { if (method === "GET" && path === "/organizations") cutOff(); },
    next: "接続を確認して、もう一度「受付状況を確認」を押してください。",
  },
  "サーバーの失敗（503）": {
    situation: "no_answer",
    answer: answerToRunPost(() => json({ code: "AI_UNAVAILABLE", message: "AI受付を現在利用できません。" }, 503)),
    next: WAIT_OR_RELEASE,
  },
  "送信の切断": {
    situation: "no_answer",
    answer: answerToRunPost(cutOff),
    next: WAIT_OR_RELEASE,
  },
  "規約の再同意待ち（403）": {
    situation: "consent_required",
    answer: answerToRunPost(() => json({ code: CONSENT_REQUIRED_CODE, message: "利用規約への同意が必要です。" }, 403)),
    next: "ブラウザの別の画面で minori を開いて同意してから、もう一度「受付状況を確認」を押してください。",
  },
  "外部AIの許可の取り消し（403）": {
    situation: "external_ai_consent_required",
    answer: answerToRunPost(() => json({ code: EXTERNAL_AI_CONSENT_REQUIRED_CODE, message: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE }, 403)),
    next: "別の画面か別の端末のブラウザで minori の作成画面を開いて許可し、この画面に戻って、もう一度「受付状況を確認」を押してください。",
  },
};

export async function revealAndAssertBlank(container, app, { byId, type }) {
  if (app.manual !== undefined) assert.equal(byId(container, app.manual.id).value, "", `${app.manual.id} は空になる`);
  for (const [id, value] of Object.entries(app.inputs)) {
    const field = byId(container, id);
    assert.equal(field.value, "", `${id} は空になる`);
    if (field.tagName === "SELECT") await type(field, value);
  }
}
