import assert from "node:assert/strict";
import test from "node:test";

import { SEISAKU_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const phases = await import("../apps/client/dist/types/app/seisaku-compose/phases.js");

const ready = {
  sourceMaterials: "落ち葉、画用紙、のり",
  targetAge: "3〜4歳",
  season: "秋",
};

test("空の材料では個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = phases.createSeisakuCheckState();
  state = phases.reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, sourceMaterials: "  " },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, "素材を入力してください。");

  state = phases.reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, targetAge: "" },
  });
  assert.equal(state.error, "対象年齢を入力してください。");

  state = phases.reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, season: " " },
  });
  assert.equal(state.error, "季節を入力してください。");

  state = phases.reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, sourceMaterials: "あ".repeat(SEISAKU_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, "素材を入力してください。");
});

test("確認は個人情報の確認で止まり、未公開を表示して生成へ進まない", () => {
  let state = phases.createSeisakuCheckState();
  state = phases.reduceSeisakuCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceSeisakuCheck(state, {
    type: "continue",
    draft: { ...ready, sourceMaterials: "👍".repeat(SEISAKU_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = phases.reduceSeisakuCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = phases.reduceSeisakuCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "unpublished", error: null });

  state = phases.reduceSeisakuCheck(state, { type: "confirm" });
  assert.equal(state.phase, "unpublished");
});

test("材料の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = phases.reduceSeisakuCheck(phases.createSeisakuCheckState(), { type: "continue", draft: ready });
  state = phases.reduceSeisakuCheck(state, { type: "confirm" });
  state = phases.reduceSeisakuCheck(state, { type: "edit" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceSeisakuCheck(state, { type: "continue", draft: ready });
  state = phases.reduceSeisakuCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = phases.reduceSeisakuCheck({ phase: "input", error: "素材を入力してください。" }, { type: "back" });
  assert.equal(state.error, "素材を入力してください。");
});
