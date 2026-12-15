import assert from "node:assert/strict";
import test from "node:test";

import { manualKeptInDraft, materialsDifferFromSavedDraft } from "../apps/client/dist/types/app/shared-form/generated-materials.js";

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

const fields = ["subject", "body"];

test("生成前の手書きがなければ、下書きの有無にかかわらず失うものはない", () => {
  assert.equal(manualKeptInDraft({ subject: "", body: "" }, null, fields), true);
});

test("生成前の手書きは、保存済みの下書きに同じ文面が残っているときだけ保存済みとみなす", () => {
  const manual = { subject: "手書きの件名", body: "" };
  assert.equal(manualKeptInDraft(manual, { subject: "手書きの件名", body: "AIの本文" }, fields), true);
  assert.equal(manualKeptInDraft(manual, { subject: "AIの件名", body: "AIの本文" }, fields), false);
  assert.equal(manualKeptInDraft(manual, null, fields), false);
});

test("引き継いだ手書きを下書きで書き換えて保存したら、手書きは保存待ちに戻る", () => {
  const manual = { subject: "手書きの件名", body: "手書きの本文" };
  assert.equal(manualKeptInDraft(manual, { ...manual }, fields), true);
  assert.equal(manualKeptInDraft(manual, { ...manual, subject: "別の件名" }, fields), false);
});
