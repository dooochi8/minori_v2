import assert from "node:assert/strict";
import test from "node:test";

import { NURIE_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const { createTextInputCheck, reduceTextInputCheck } = await import("../apps/client/dist/types/app/text-generation/input-check.js");
const { textInputError } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
const { imageNavigationDiscardsInput } = await import("../apps/client/dist/types/app/image-generation/compose-definition.js");
const { nurieCompose } = await import("../apps/client/dist/types/app/nurie-compose/definition.js");

const reduceNurieCheck = (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(nurieCompose, values));

const ready = {
  theme: "ぞう",
  target_age: "1〜2歳",
};

test("空の題材では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = createTextInputCheck();
  for (const blank of ["", "  "]) {
    state = reduceNurieCheck(state, { type: "continue", draft: { ...ready, theme: blank } });
    assert.equal(state.phase, "input");
    assert.deepEqual(state.error, { field: "theme", message: "テーマを入力してください。" });
  }

  state = reduceNurieCheck(state, {
    type: "continue",
    draft: { ...ready, target_age: "" },
  });
  assert.deepEqual(state.error, { field: "target_age", message: "対象年齢を選んでください。" });

  state = reduceNurieCheck(state, {
    type: "continue",
    draft: { ...ready, target_age: "年長" },
  });
  assert.deepEqual(state.error, { field: "target_age", message: "対象年齢を選んでください。" });

  state = reduceNurieCheck(state, {
    type: "continue",
    draft: { ...ready, theme: "あ".repeat(NURIE_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "theme", message: `テーマは${NURIE_TEXT_MAX_LENGTH}文字までです。` });
});

test("個人情報の確認は明示操作でのみ生成準備へ進む", () => {
  let state = createTextInputCheck();
  state = reduceNurieCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = reduceNurieCheck(state, {
    type: "continue",
    draft: { ...ready, theme: "👍".repeat(NURIE_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = reduceNurieCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = reduceNurieCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "confirmed", error: null });

  state = reduceNurieCheck(state, { type: "confirm" });
  assert.equal(state.phase, "confirmed");
});

test("題材の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = reduceNurieCheck(createTextInputCheck(), { type: "continue", draft: ready });
  state = reduceNurieCheck(state, { type: "confirm" });
  state = reduceNurieCheck(state, { type: "edit", field: "theme" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = reduceNurieCheck(state, { type: "continue", draft: ready });
  state = reduceNurieCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = reduceNurieCheck({ phase: "input", error: { field: "theme", message: "テーマを入力してください。" } }, { type: "back" });
  assert.deepEqual(state.error, { field: "theme", message: "テーマを入力してください。" });
});


test("Run IDのquery変更は入力破棄確認を重ねず、再読込でも同じ画面として扱う", () => {
  const current = { pathname: "/ai/nurie", search: "?runId=run-old" };
  assert.equal(imageNavigationDiscardsInput(current, { pathname: "/ai/nurie", search: "" }), false);
  assert.equal(imageNavigationDiscardsInput(current, current), false);
  assert.equal(imageNavigationDiscardsInput(current, { pathname: "/runs", search: "" }), true);
});
