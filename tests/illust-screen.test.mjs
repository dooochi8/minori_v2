import assert from "node:assert/strict";
import test from "node:test";

import { ILLUST_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const { createTextInputCheck, reduceTextInputCheck } = await import("../apps/client/dist/types/app/text-generation/input-check.js");
const { textInputError } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
const { illustCompose } = await import("../apps/client/dist/types/app/illust-compose/definition.js");

const reduceIllustCheck = (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(illustCompose, values));

const ready = {
  content: "園庭の大きな木",
  style: "やわらかい水彩",
};

test("空の題材では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = createTextInputCheck();
  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "  " },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "content", message: "内容を入力してください。" });

  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "" },
  });
  assert.deepEqual(state.error, { field: "style", message: "画風を入力してください。" });

  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "  " },
  });
  assert.deepEqual(state.error, { field: "style", message: "画風を入力してください。" });

  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "あ".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "content", message: `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。` });

  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "あ".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.deepEqual(state.error, { field: "style", message: `画風は${ILLUST_TEXT_MAX_LENGTH}文字までです。` });

  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "👍".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.deepEqual(state.error, { field: "content", message: `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。` });
});

test("個人情報の確認は、入力を受け付けたあとの明示操作でだけ終わる", () => {
  let state = createTextInputCheck();
  state = reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "👍".repeat(ILLUST_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = reduceIllustCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "confirmed", error: null });

  state = reduceIllustCheck(state, { type: "confirm" });
  assert.equal(state.phase, "confirmed");
});

test("題材の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = reduceIllustCheck(createTextInputCheck(), { type: "continue", draft: ready });
  state = reduceIllustCheck(state, { type: "confirm" });
  state = reduceIllustCheck(state, { type: "edit", field: "style" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = reduceIllustCheck(state, { type: "continue", draft: ready });
  state = reduceIllustCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = reduceIllustCheck({ phase: "input", error: { field: "content", message: "内容を入力してください。" } }, { type: "back" });
  assert.deepEqual(state.error, { field: "content", message: "内容を入力してください。" });
});


test("入力編集は以前の確認を取り消し、修正後は個人情報の再確認が必要になる", () => {
  let state = reduceIllustCheck(createTextInputCheck(), { type: "continue", draft: ready });
  state = reduceIllustCheck(state, { type: "confirm" });
  state = reduceIllustCheck(state, { type: "edit", field: "style" });
  state = reduceIllustCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });
  state = reduceIllustCheck(state, { type: "continue", draft: { ...ready, style: "" } });
  assert.deepEqual(state.error, { field: "style", message: "画風を入力してください。" });
  state = reduceIllustCheck(state, { type: "edit", field: "style" });
  assert.deepEqual(state, { phase: "input", error: null });
  state = reduceIllustCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");
});


test("送る入力は前後の空白を除いた写しで、元の下書きの書換えに追従しない", () => {
  const draft = { content: "  園庭の大きな木  ", style: "  やわらかい水彩  " };
  const request = illustCompose.toRequest(draft);
  draft.content = "後から書き換えた内容";
  assert.deepEqual(request, { kind: "accepted", input: ready });
  assert.deepEqual(illustCompose.toRequest({ ...ready, style: "  " }), { kind: "rejected", field: "style" });
});
