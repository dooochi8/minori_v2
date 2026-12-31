import assert from "node:assert/strict";
import test from "node:test";

import { SEISAKU_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const { createTextInputCheck, reduceTextInputCheck } = await import("../apps/client/dist/types/app/text-generation/input-check.js");
const { textInputError } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
const { seisakuCompose } = await import("../apps/client/dist/types/app/seisaku-compose/definition.js");

const reduceSeisakuCheck = (state, action) => reduceTextInputCheck(state, action, (draft) => textInputError(seisakuCompose, draft));

const ready = {
  source_materials: "落ち葉、画用紙、のり",
  target_age: "3〜4歳",
  season: "秋",
};

test("空の材料では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = createTextInputCheck();
  state = reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, source_materials: "  " },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "source_materials", message: "素材を入力してください。" });

  state = reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, target_age: "" },
  });
  assert.deepEqual(state.error, { field: "target_age", message: "対象年齢を入力してください。" });

  state = reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, season: " " },
  });
  assert.deepEqual(state.error, { field: "season", message: "季節を入力してください。" });

  state = reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, source_materials: "あ".repeat(SEISAKU_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.deepEqual(state.error, { field: "source_materials", message: `素材は${SEISAKU_TEXT_MAX_LENGTH}文字までです。` });
});

test("個人情報の確認後だけ生成可能な確認済み状態へ進む", () => {
  let state = createTextInputCheck();
  state = reduceSeisakuCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, source_materials: "👍".repeat(SEISAKU_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = reduceSeisakuCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = reduceSeisakuCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "confirmed", error: null });

  state = reduceSeisakuCheck(state, { type: "confirm" });
  assert.equal(state.phase, "confirmed");
});

test("材料の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = reduceSeisakuCheck(createTextInputCheck(), { type: "continue", draft: ready });
  state = reduceSeisakuCheck(state, { type: "confirm" });
  state = reduceSeisakuCheck(state, { type: "edit", field: "season" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = reduceSeisakuCheck(state, { type: "continue", draft: ready });
  state = reduceSeisakuCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = reduceSeisakuCheck({ phase: "input", error: { field: "source_materials", message: "素材を入力してください。" } }, { type: "back" });
  assert.deepEqual(state.error, { field: "source_materials", message: "素材を入力してください。" });
});
