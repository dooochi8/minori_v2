import assert from "node:assert/strict";
import test from "node:test";

const versions = await import("../apps/client/dist/types/app/shared-form/version-share.js");
const samples = await import("../apps/client/dist/types/app/shared-form/sample-run.js");

test("新しい入力は生成回数を1に戻す", () => {
  const again = samples.nextCompletedDraft(4, "initial");
  assert.equal(again.turn, 1);
  assert.match(again.draft, /合成の下書き/u);
  assert.doesNotMatch(again.draft, /再生成/u);
  const regenerated = samples.nextCompletedDraft(again.turn, "regenerate");
  assert.equal(regenerated.turn, 2);
  assert.match(regenerated.draft, /2回目/u);
});

test("自動保存は版を作らず、明示保存は直近20版だけ残す", () => {
  const original = versions.beginFormDocument("原文");
  assert.equal(versions.autosaveFormDocument(original, "原文"), original);
  let document = versions.autosaveFormDocument(original, "編集");
  assert.equal(document.versions.length, 0);
  assert.equal(document.revision, 2);
  for (let index = 0; index < 21; index += 1) {
    document = versions.autosaveFormDocument(document, `版${index}`);
    document = versions.saveFormVersion(document);
  }
  assert.equal(document.versions.length, 20);
  assert.equal(document.versions[0].text, "版1");
  assert.equal(document.versions[19].text, "版20");
  assert.deepEqual([...document.originals], ["原文"]);
});

test("戻す操作は版を消費せず、再生成は編集を残して原文を分ける", () => {
  let document = versions.autosaveFormDocument(versions.beginFormDocument("原文"), "編集");
  document = versions.saveFormVersion(document);
  document = versions.autosaveFormDocument(document, "さらに編集");
  const restored = versions.restoreFormVersion(document, document.versions[0].id);
  assert.equal(restored.current, "編集");
  assert.equal(restored.versions.length, 1);
  assert.equal(restored.revision, document.revision + 1);

  const regenerated = versions.regenerateFormDocument(restored, "新しい原文");
  assert.equal(regenerated.current, "編集");
  assert.deepEqual([...regenerated.originals], ["原文", "新しい原文"]);
  assert.equal(regenerated.versions.length, 1);

  const replaced = versions.regenerateFormDocument(versions.beginFormDocument("原文"), "新しい原文");
  assert.equal(replaced.current, "新しい原文");
  assert.deepEqual([...replaced.originals], ["原文", "新しい原文"]);
});

test("共有は今の下書きを固定し、改訂が違えば409で版を消費しない", () => {
  const document = versions.saveFormVersion(versions.autosaveFormDocument(versions.beginFormDocument("原文"), "編集"));
  const shared = versions.shareFormDocument(document, document.revision, "organization");
  assert.equal(shared.status, 201);
  assert.equal(shared.snapshot.text, "編集");
  assert.equal(shared.snapshot.draftRevision, document.revision);
  assert.deepEqual(Object.keys(shared.snapshot).sort(), ["draftRevision", "text", "visibility"]);
  assert.equal(shared.document.versions.length, document.versions.length);
  assert.equal(versions.textToCopy(document), "編集");

  const conflict = versions.shareFormDocument(document, document.revision - 1, "managers");
  assert.equal(conflict.status, 409);
  assert.equal(Object.hasOwn(conflict, "snapshot"), false);
  assert.equal(conflict.document, document);
});

test("手動編集と同じAI原文が返っても次の再生成で編集本文を失わない", () => {
  let document = versions.autosaveFormDocument(versions.beginFormDocument("A"), "B");
  document = versions.saveFormVersion(document);
  const shared = versions.shareFormDocument(document, document.revision, "organization");
  document = versions.regenerateFormDocument(document, "B");
  document = versions.regenerateFormDocument(document, "C");
  assert.equal(document.current, "B");
  assert.deepEqual(document.originals, ["A", "B", "C"]);
  assert.deepEqual(document.versions.map((version) => version.text), ["B"]);
  assert.equal(shared.snapshot.text, "B");
});

test("AI原文と同じ保存版を復元しても再生成で置換しない", () => {
  let document = versions.saveFormVersion(versions.beginFormDocument("A"));
  document = versions.restoreFormVersion(document, document.versions[0].id);
  document = versions.regenerateFormDocument(document, "B");
  assert.equal(document.current, "A");
  assert.equal(document.versions.length, 1);
});

test("AI原文へ手動で戻した本文も利用者の編集として保持する", () => {
  let document = versions.autosaveFormDocument(versions.beginFormDocument("A"), "B");
  document = versions.autosaveFormDocument(document, "A");
  document = versions.regenerateFormDocument(document, "C");
  assert.equal(document.current, "A");
  assert.equal(document.versions.length, 0);
});

test("文書の由来は実編集と有効版の復元で切り替わり、同文でも復元は改訂を進める", () => {
  const generated = versions.beginFormDocument("A");
  assert.equal(generated.currentSource, "generated");
  assert.equal(versions.autosaveFormDocument(generated, "A"), generated);
  const edited = versions.autosaveFormDocument(generated, "B");
  assert.equal(edited.currentSource, "edited");
  assert.equal(versions.restoreFormVersion(edited, -1), edited);
  const saved = versions.saveFormVersion(generated);
  const restored = versions.restoreFormVersion(saved, saved.versions[0].id);
  assert.equal(restored.currentSource, "restored");
  assert.equal(restored.revision, saved.revision + 1);
  assert.equal(versions.shareFormDocument(restored, saved.revision, "organization").status, 409);
  assert.equal(restored.versions, saved.versions);
  const regenerated = versions.regenerateFormDocument(restored, "B");
  assert.equal(regenerated.currentSource, "restored");
  assert.equal(regenerated.revision, restored.revision);
  assert.equal(regenerated.current, "A");
});

test("未編集の本文だけがAI原文に追従し、同文の再生成は改訂を増やさない", () => {
  const document = versions.beginFormDocument("A");
  const same = versions.regenerateFormDocument(document, "A");
  assert.equal(same.revision, document.revision);
  assert.equal(same.currentSource, "generated");
  assert.deepEqual(same.originals, ["A", "A"]);
  const next = versions.regenerateFormDocument(same, "B");
  assert.equal(next.current, "B");
  assert.equal(next.currentSource, "generated");
  assert.equal(next.revision, same.revision + 1);
});
