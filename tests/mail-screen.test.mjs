import assert from "node:assert/strict";
import test from "node:test";

import { MAIL_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const phases = await import("../apps/client/dist/types/app/mail-compose/phases.js");

const ready = {
  originalEmail: "明日のおやつは持参でお願いします。",
  replyPoints: "持参で問題ありません。",
  tone: "ビジネス（敬語）",
  language: "日本語",
};

test("空の材料では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = phases.createMailCheckState();
  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, originalEmail: "  " },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, "受信したメールを入力してください。");

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, replyPoints: "" },
  });
  assert.equal(state.error, "返信で伝える要点を入力してください。");

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, tone: "未定義" },
  });
  assert.equal(state.error, "トーンを確認してください。");

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, language: "未定義" },
  });
  assert.equal(state.error, "言語を確認してください。");

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, originalEmail: "あ".repeat(MAIL_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, "受信したメールを入力してください。");
});

test("確認は個人情報の確認で止まり、未公開を表示して生成へ進まない", () => {
  let state = phases.createMailCheckState();
  state = phases.reduceMailCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, originalEmail: "👍".repeat(MAIL_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = phases.createMailCheckState();
  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, tone: "", language: "" },
  });
  assert.deepEqual(state, { phase: "privacy", error: null });

  state = phases.reduceMailCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = phases.reduceMailCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "unpublished", error: null });

  state = phases.reduceMailCheck(state, { type: "confirm" });
  assert.equal(state.phase, "unpublished");
});

test("材料の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = phases.reduceMailCheck(phases.createMailCheckState(), { type: "continue", draft: ready });
  state = phases.reduceMailCheck(state, { type: "confirm" });
  state = phases.reduceMailCheck(state, { type: "edit" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceMailCheck(state, { type: "continue", draft: ready });
  state = phases.reduceMailCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = phases.reduceMailCheck({ phase: "input", error: "受信したメールを入力してください。" }, { type: "back" });
  assert.equal(state.error, "受信したメールを入力してください。");
});
