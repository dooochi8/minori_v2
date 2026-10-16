import assert from "node:assert/strict";
import test from "node:test";

import { YOUROKU_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";

const phases = await import("../apps/client/dist/types/app/youroku-compose/phases.js");

const ready = {
  grade: "年長",
  episode: "積み木で長い道を作り、隣の友達に通してよいと声をかけた。",
  priorRecord: "",
};

test("空の学年とエピソードでは個人情報の確認へ進まず、項目ごとの案内を出す", () => {
  let state = phases.createYourokuCheckState();
  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, grade: "" },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, "学年を選んでください。");

  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, grade: "年少以上" },
  });
  assert.equal(state.error, "学年を選んでください。");

  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, episode: "  " },
  });
  assert.equal(state.error, "今年のエピソードを入力してください。");

  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, episode: "あ".repeat(YOUROKU_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, `今年のエピソードは${YOUROKU_TEXT_MAX_LENGTH}文字までです。`);

  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, priorRecord: "あ".repeat(YOUROKU_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.error, `前年度記録は${YOUROKU_TEXT_MAX_LENGTH}文字までです。`);

  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, episode: "👍".repeat(YOUROKU_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.error, `今年のエピソードは${YOUROKU_TEXT_MAX_LENGTH}文字までです。`);
});

test("空の前年度記録は確認へ進み、未公開で止まり生成へ進まない", () => {
  let state = phases.createYourokuCheckState();
  state = phases.reduceYourokuCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceYourokuCheck(state, {
    type: "continue",
    draft: { ...ready, episode: "👍".repeat(YOUROKU_TEXT_MAX_LENGTH) },
  });
  assert.equal(state.phase, "privacy");

  state = phases.reduceYourokuCheck(state, { type: "continue", draft: ready });
  assert.equal(state.phase, "privacy");

  state = phases.reduceYourokuCheck(state, { type: "confirm" });
  assert.deepEqual(state, { phase: "unpublished", error: null });

  state = phases.reduceYourokuCheck(state, { type: "confirm" });
  assert.equal(state.phase, "unpublished");
});

test("材料の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = phases.reduceYourokuCheck(phases.createYourokuCheckState(), { type: "continue", draft: ready });
  state = phases.reduceYourokuCheck(state, { type: "confirm" });
  state = phases.reduceYourokuCheck(state, { type: "edit" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceYourokuCheck(state, { type: "continue", draft: ready });
  state = phases.reduceYourokuCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = phases.reduceYourokuCheck({ phase: "input", error: "学年を選んでください。" }, { type: "back" });
  assert.equal(state.error, "学年を選んでください。");
});
