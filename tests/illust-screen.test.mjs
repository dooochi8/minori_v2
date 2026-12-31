import assert from "node:assert/strict";
import test from "node:test";

import { ILLUST_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const phases = await import("../apps/client/dist/types/app/illust-compose/phases.js");

const ready = {
  content: "園庭の大きな木",
  style: "やわらかい水彩",
};

test("空の題材では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = phases.createIllustCheckState();
  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "  " },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "content", message: "内容を入力してください。" });

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "" },
  });
  assert.deepEqual(state.error, { field: "style", message: "画風を入力してください。" });

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "  " },
  });
  assert.deepEqual(state.error, { field: "style", message: "画風を入力してください。" });

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "あ".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "content", message: `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。` });

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "あ".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.deepEqual(state.error, { field: "style", message: `画風は${ILLUST_TEXT_MAX_LENGTH}文字までです。` });

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "👍".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.deepEqual(state.error, { field: "content", message: `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。` });
});

test("確認前は送信対象を持たず、個人情報の確認後に同じ入力を送信対象にする", () => {
  let state = phases.createIllustCheckState();
  state = phases.reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "👍".repeat(ILLUST_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = phases.reduceIllustCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = phases.reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "confirmed", input: { ...ready, content: "👍".repeat(ILLUST_TEXT_MAX_LENGTH) }, error: null });

  state = phases.reduceIllustCheck(state, { type: "confirm" });
  assert.equal(state.phase, "confirmed");
});

test("題材の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = phases.reduceIllustCheck(phases.createIllustCheckState(), { type: "continue", draft: ready });
  state = phases.reduceIllustCheck(state, { type: "confirm" });
  state = phases.reduceIllustCheck(state, { type: "edit", field: "style" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceIllustCheck(state, { type: "continue", draft: ready });
  state = phases.reduceIllustCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = phases.reduceIllustCheck({ phase: "input", error: { field: "content", message: "内容を入力してください。" } }, { type: "back" });
  assert.deepEqual(state.error, { field: "content", message: "内容を入力してください。" });
});


test("入力編集は以前の確認を取り消し、修正後は個人情報の再確認が必要になる", () => {
  let state = phases.reduceIllustCheck(phases.createIllustCheckState(), { type: "continue", draft: ready });
  state = phases.reduceIllustCheck(state, { type: "confirm" });
  state = phases.reduceIllustCheck(state, { type: "edit", field: "style" });
  state = phases.reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });
  state = phases.reduceIllustCheck(state, { type: "continue", draft: { ...ready, style: "" } });
  assert.deepEqual(state.error, { field: "style", message: "画風を入力してください。" });
  state = phases.reduceIllustCheck(state, { type: "edit", field: "style" });
  assert.deepEqual(state, { phase: "input", error: null });
  state = phases.reduceIllustCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");
});


test("個人情報の確認対象は正規化済みの入力を固定し、元の下書きの書換えに追従しない", () => {
  const draft = { content: "  園庭の大きな木  ", style: "  やわらかい水彩  " };
  const state = phases.reduceIllustCheck(phases.createIllustCheckState(), { type: "continue", draft });
  draft.content = "後から書き換えた内容";
  assert.deepEqual(state, { phase: "privacy", input: ready, error: null });
  const confirmed = phases.reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(confirmed, { phase: "confirmed", input: ready, error: null });
  assert.deepEqual(phases.reduceIllustCheck(confirmed, { type: "edit", field: "style" }), { phase: "input", error: null });
});
