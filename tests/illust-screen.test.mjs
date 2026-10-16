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
  assert.equal(state.error, "内容を入力してください。");

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "" },
  });
  assert.equal(state.error, "画風を入力してください。");

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "  " },
  });
  assert.equal(state.error, "画風を入力してください。");

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "あ".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.phase, "input");
  assert.equal(state.error, `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。`);

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, style: "あ".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.error, `画風は${ILLUST_TEXT_MAX_LENGTH}文字までです。`);

  state = phases.reduceIllustCheck(state, {
    type: "continue",
    draft: { ...ready, content: "👍".repeat(ILLUST_TEXT_MAX_LENGTH + 1) },
  });
  assert.equal(state.error, `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。`);
});

test("確認は個人情報の確認で止まり、未公開を表示して生成へ進まない", () => {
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
  assert.deepEqual(state, { phase: "unpublished", error: null });

  state = phases.reduceIllustCheck(state, { type: "confirm" });
  assert.equal(state.phase, "unpublished");
});

test("題材の編集と戻りは入力へ戻り、入力中の案内は戻りでは消えない", () => {
  let state = phases.reduceIllustCheck(phases.createIllustCheckState(), { type: "continue", draft: ready });
  state = phases.reduceIllustCheck(state, { type: "confirm" });
  state = phases.reduceIllustCheck(state, { type: "edit" });
  assert.deepEqual(state, { phase: "input", error: null });

  state = phases.reduceIllustCheck(state, { type: "continue", draft: ready });
  state = phases.reduceIllustCheck(state, { type: "back" });
  assert.equal(state.phase, "input");
  state = phases.reduceIllustCheck({ phase: "input", error: "内容を入力してください。" }, { type: "back" });
  assert.equal(state.error, "内容を入力してください。");
});
