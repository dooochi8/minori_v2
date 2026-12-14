import assert from "node:assert/strict";
import test from "node:test";

import { inputAwaitsSave } from "../apps/client/dist/types/app/shared-form/settled-input.js";

const sent = { runId: "run-one", values: ["園庭開放は中止です。", "了解した。", ""] };

test("材料が空なら、離脱しても失うものはない", () => {
  assert.equal(inputAwaitsSave(["", "", ""], null, null), false);
});

test("まだ生成していない材料は、保存されていない変更として扱う", () => {
  assert.equal(inputAwaitsSave(["園庭開放は中止です。", "", ""], null, null), true);
});

test("生成に使った材料から作った下書きを保存済みなら、材料は保存待ちではない", () => {
  assert.equal(inputAwaitsSave([...sent.values], sent, "run-one"), false);
});

test("下書きを保存した後に材料を書き換えたら、保存されていない変更として扱う", () => {
  assert.equal(inputAwaitsSave(["園庭開放は延期です。", "了解した。", ""], sent, "run-one"), true);
  assert.equal(inputAwaitsSave(["園庭開放は中止です。", "了解した。", "丁寧"], sent, "run-one"), true);
});

test("下書きを保存していない、または別の実行の下書きを表示しているなら、材料は保存待ちのまま", () => {
  assert.equal(inputAwaitsSave([...sent.values], sent, null), true);
  assert.equal(inputAwaitsSave([...sent.values], sent, "run-two"), true);
});
