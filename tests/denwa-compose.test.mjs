import assert from "node:assert/strict";
import test from "node:test";

import { DENWA_FIXTURES, DENWA_PARENT_STATES } from "../packages/contracts/dist/index.js";
import { denwaCompose } from "../apps/client/dist/types/app/denwa-compose/definition.js";
import { blankTextInputs, shownTextInputRows, textComposeRequest, textComposeRunView, textInputError } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const { APPS, byId, findAll, open } = await import("./helpers/text-compose-screen.mjs");

const { inputs } = denwaCompose;
const filled = { ...blankTextInputs(inputs), purpose: "けがの報告", facts: "転んだ" };
const [{ draft }] = DENWA_FIXTURES;
const completed = { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "denwa", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(draft) }, artifactIds: [] };
const view = (overrides) => textComposeRunView(denwaCompose, { kind: "ready", run: { ...completed, ...overrides } });

test("保護者電話対応の画面：空・拒否・失敗・取消を、下書きができたときと別の文で伝える", () => {
  const ready = view({});
  assert.deepEqual([ready.kind, ready.draft], ["draft", draft]);
  const said = { draft: /下書きを取得しました。/u, empty: /空でした。/u, refused: /生成できませんでした。/u, failed: /失敗しました。/u, cancelled: /取り消されました。/u };
  const messages = { draft: ready.message };
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    const ended = view({ status: "failed", outcome: { kind, code: kind === "cancelled" ? null : "test" }, result: null });
    assert.equal(ended.kind, kind);
    messages[kind] = ended.message;
  }
  for (const [kind, message] of Object.entries(messages)) {
    for (const [other, pattern] of Object.entries(said)) assert.equal(pattern.test(message), other === kind, `${kind}: ${message}`);
  }
});

test("保護者電話対応の画面：事実の欄で名前を書かないように案内し、できた下書きは電話の前に約束を確かめるよう伝える", () => {
  assert.match(inputs.facts.hint, /子どもや保護者の名前は書かないでください。/u);
  assert.match(view({}).message, /電話をかける前に.*約束がないか/u);
});

test("保護者電話対応の画面：足りない欄と長すぎる欄を名指しし、選んでいない任意の欄は送らない", () => {
  assert.deepEqual(shownTextInputRows(inputs, filled), [["purpose"], ["facts"], ["parent_state", "avoid"]]);
  assert.deepEqual(textInputError(denwaCompose, blankTextInputs(inputs)), { field: "purpose", message: "電話の用件を入力してください。" });
  assert.deepEqual(textInputError(denwaCompose, { ...filled, facts: " " }), { field: "facts", message: "伝える事実を入力してください。" });
  assert.deepEqual(textInputError(denwaCompose, { ...filled, parent_state: "クレーマー" }), { field: "parent_state", message: "保護者の様子を選んでください。" });
  assert.deepEqual(textInputError(denwaCompose, { ...filled, avoid: "あ".repeat(501) }), { field: "avoid", message: "避けたいことは500文字までです。" });
  assert.deepEqual(textComposeRequest(denwaCompose, filled), { kind: "accepted", input: { purpose: "けがの報告", facts: "転んだ" } });
});

test("保護者電話対応の画面：保護者の様子は「指定なし」と6つだけを、決めた順に出す", async () => {
  const { container, unmount } = await open(APPS["保護者電話対応"]);
  try {
    const options = findAll(byId(container, "denwa-parent-state"), (node) => node.tagName === "OPTION").map((option) => [option.value, option.textContent]);
    assert.deepEqual(options, [["", "指定なし"], ...DENWA_PARENT_STATES.map((state) => [state, state])]);
  } finally {
    unmount();
  }
});
