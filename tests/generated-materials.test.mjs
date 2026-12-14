import assert from "node:assert/strict";
import test from "node:test";

import { manualValueInDraft, materialsDifferFromSavedDraft } from "../apps/client/dist/types/app/shared-form/generated-materials.js";

const generatedFrom = { runId: "run-one", materials: { originalEmail: "園庭開放は中止です。", replyPoints: "了解した。", tone: "" } };

test("材料が空なら、離脱しても失うものはない", () => {
  assert.equal(materialsDifferFromSavedDraft({ originalEmail: "", replyPoints: "", tone: "" }, null, null), false);
});

test("まだ生成していない材料は、保存されていない変更として扱う", () => {
  assert.equal(materialsDifferFromSavedDraft({ originalEmail: "園庭開放は中止です。", replyPoints: "", tone: "" }, null, null), true);
});

test("生成に使った材料から作った下書きを保存済みなら、材料は保存待ちではない", () => {
  assert.equal(materialsDifferFromSavedDraft({ ...generatedFrom.materials }, generatedFrom, "run-one"), false);
});

test("下書きを保存した後に材料を書き換えたら、どの欄でも保存されていない変更として扱う", () => {
  for (const key of Object.keys(generatedFrom.materials)) {
    assert.equal(materialsDifferFromSavedDraft({ ...generatedFrom.materials, [key]: "書き換え" }, generatedFrom, "run-one"), true, key);
  }
});

test("下書きを保存していない、または別の実行の下書きを表示しているなら、材料は保存待ちのまま", () => {
  assert.equal(materialsDifferFromSavedDraft({ ...generatedFrom.materials }, generatedFrom, null), true);
  assert.equal(materialsDifferFromSavedDraft({ ...generatedFrom.materials }, generatedFrom, "run-two"), true);
});

test("生成前の手書きは、下書きへ引き継いだか、前に引き継いだものと同じときだけ下書きに入ったとみなす", () => {
  assert.equal(manualValueInDraft("手書きの件名", true, undefined), "手書きの件名");
  assert.equal(manualValueInDraft("手書きの件名", false, undefined), "");
  assert.equal(manualValueInDraft("手書きの件名", false, ""), "");
  assert.equal(manualValueInDraft("手書きの件名", false, "手書きの件名"), "手書きの件名");
  assert.equal(manualValueInDraft("書き直した件名", false, "手書きの件名"), "");
});

test("引き継がなかった手書きが残っていると、下書きを保存しても保存待ちのまま", () => {
  const current = { ...generatedFrom.materials, subject: "手書きの件名" };
  const recorded = { runId: "run-one", materials: { ...generatedFrom.materials, subject: manualValueInDraft("手書きの件名", false, undefined) } };
  assert.equal(materialsDifferFromSavedDraft(current, recorded, "run-one"), true);
});
