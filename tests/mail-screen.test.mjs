import assert from "node:assert/strict";
import test from "node:test";

import { MAIL_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const { createTextInputCheck } = await import("../apps/client/dist/types/app/text-generation/input-check.js");
const phases = await import("../apps/client/dist/types/app/mail-compose/phases.js");

const ready = {
  originalEmail: "明日のおやつは持参でお願いします。",
  replyPoints: "持参で問題ありません。",
  tone: "ビジネス（敬語）",
  language: "日本語",
};

test("空の材料では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = createTextInputCheck();
  for (const blank of ["", "  "]) {
    state = phases.reduceMailCheck(state, { type: "continue", draft: { ...ready, originalEmail: blank } });
    assert.equal(state.phase, "input");
    assert.deepEqual(state.error, { field: "original_email", message: "受信したメールを入力してください。" });

    state = phases.reduceMailCheck(state, { type: "continue", draft: { ...ready, replyPoints: blank } });
    assert.deepEqual(state.error, { field: "reply_points", message: "返信で伝える要点を入力してください。" });
  }

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, tone: "未定義" },
  });
  assert.deepEqual(state.error, { field: "tone", message: "トーンを確認してください。" });

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, language: "未定義" },
  });
  assert.deepEqual(state.error, { field: "language", message: "言語を確認してください。" });

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, originalEmail: "あ".repeat(MAIL_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "original_email", message: `受信したメールは${MAIL_TEXT_MAX_LENGTH}文字までです。` });
});

test("確認は生成可能な段階へ進むが、それ自体で生成しない", () => {
  let state = createTextInputCheck();
  state = phases.reduceMailCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, originalEmail: "👍".repeat(MAIL_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = createTextInputCheck();
  state = phases.reduceMailCheck(state, {
    type: "continue",
    draft: { ...ready, tone: "", language: "" },
  });
  assert.deepEqual(state, { phase: "privacy", error: null });

  state = phases.reduceMailCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = phases.reduceMailCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "confirmed", error: null });

  state = phases.reduceMailCheck(state, { type: "confirm" });
  assert.equal(state.phase, "confirmed");
});

test("材料の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = phases.reduceMailCheck(createTextInputCheck(), { type: "continue", draft: ready });
  state = phases.reduceMailCheck(state, { type: "confirm" });
  state = phases.reduceMailCheck(state, { type: "edit", field: "original_email" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceMailCheck(state, { type: "continue", draft: ready });
  state = phases.reduceMailCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = phases.reduceMailCheck({ phase: "input", error: { field: "original_email", message: "受信したメールを入力してください。" } }, { type: "back" });
  assert.deepEqual(state.error, { field: "original_email", message: "受信したメールを入力してください。" });
});
