import assert from "node:assert/strict";
import test from "node:test";

import { DENWA_PARENT_STATES } from "../packages/contracts/dist/index.js";
import { denwaCompose } from "../apps/client/dist/types/app/denwa-compose/definition.js";
import { blankTextInputs, shownTextInputRows, textComposeRequest, textInputError } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const { APPS, byId, findAll, open } = await import("./helpers/text-compose-screen.mjs");

const { inputs } = denwaCompose;
const filled = { ...blankTextInputs(inputs), purpose: "けがの報告", facts: "転んだ" };

test("保護者電話対応の画面：用件と事実の欄で名前を書かないように、急ぐときは園の対応を先にするように案内し、できた下書きは電話の前に約束と相手を確かめるよう伝える", () => {
  assert.match(inputs.facts.hint, /子どもや保護者の名前は書かないでください。/u);
  assert.match(inputs.purpose.hint, /名前を入れずに.*急ぐ.*園の決まりの対応を先に/u);
  assert.match(inputs.avoid.hint, /事実は省きません。/u);
  assert.match(denwaCompose.copy.run.draft, /電話をかける前に.*約束がないか.*相手が保護者の方かを先に確かめ/u);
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
