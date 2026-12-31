import assert from "node:assert/strict";
import test from "node:test";

import { ASOBI_MISSING_TOOL_MARK, TEXT_FIELD_LABELS } from "../packages/contracts/dist/index.js";
import { asobiCompose } from "../apps/client/dist/types/app/asobi-compose/definition.js";
import { blankTextInputs, shownTextInputRows, textComposeRequest, textInputError } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

await import("./helpers/text-compose-screen.mjs");
const { default: AsobiRoute } = await import("../apps/client/dist/types/app/routes/asobi.js");

const { inputs, copy } = asobiCompose;
const near = { age: "3歳児", place: "保育室", group_size: "20人" };
const filled = { ...blankTextInputs(inputs), ...near };

test("保育あそび提案の画面：名前と診断名を書かないように、具合が悪い子や水の遊びは人が先に決めるように案内する", () => {
  const { lede, notice } = AsobiRoute().props;
  assert.match(lede, /3つの遊びと安全の注意の下書き/u);
  assert.match(notice.details, /^安全の注意は、すべての危険を書いたものではありません。遊ぶ前に、.*アレルギー、子どもの体調を、人が確認してください。/u);
  assert.match(notice.details, /具合が悪い子やけがをした子がいるときは、遊びより先に園の決まりの対応を/u);
  assert.match(notice.details, /水を使う遊びは、見守るだけの職員を決められるときだけに/u);
  assert.match(notice.details, /「コピー」と園内共有には、「安全の注意」も入ります。/u);
  assert.match(inputs.age.hint, /いちばん下の年齢も書いて/u);
  assert.match(inputs.aim.hint, /子どもの名前や診断名は書かないでください。/u);
  assert.match(copy.privacyNotice, /子どもの名前など不要な個人情報/u);
});

test("保育あそび提案の画面：下書きと再生成の案内は、下書きに出る言葉で、直した遊びと安全の注意の食い違いを知らせる", () => {
  const cares = `「${TEXT_FIELD_LABELS.asobi.safety_notes}」`;
  assert.ok(copy.run.draft.includes(`「${ASOBI_MISSING_TOOL_MARK}」と書かれた物は、用意できるかを`));
  assert.ok(copy.run.draft.includes(`遊びを直したら、${cares}も合わせて直してください。`));
  assert.ok(copy.generateNote.includes(`直した遊びが残ったときは、${cares}がその遊びに合っているかを確かめてください。`));
});

test("保育あそび提案の画面：足りない欄と長すぎる欄を名指しし、書いていない任意の欄は送らない", () => {
  assert.deepEqual(shownTextInputRows(inputs, filled), [["age", "place"], ["group_size", "tools"], ["aim"]]);
  assert.deepEqual(textInputError(asobiCompose, blankTextInputs(inputs)), { field: "age", message: "年齢を入力してください。" });
  assert.deepEqual(textInputError(asobiCompose, { ...filled, place: " " }), { field: "place", message: "場所を入力してください。" });
  assert.deepEqual(textInputError(asobiCompose, { ...filled, group_size: "" }), { field: "group_size", message: "人数を入力してください。" });
  assert.deepEqual(textInputError(asobiCompose, { ...filled, tools: "あ".repeat(501) }), { field: "tools", message: "使える道具は500文字までです。" });
  assert.deepEqual(textInputError(asobiCompose, { ...filled, aim: "あ".repeat(501) }), { field: "aim", message: "ねらいや今の様子は500文字までです。" });
  assert.deepEqual(textComposeRequest(asobiCompose, filled), { kind: "accepted", input: near });
});
