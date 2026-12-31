import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { ASOBI_MISSING_TOOL_MARK, TEXT_FIELD_LABELS } from "../packages/contracts/dist/index.js";
import { asobiCompose } from "../apps/client/dist/types/app/asobi-compose/definition.js";
import { blankTextInputs, shownTextInputRows, textComposeRequest, textInputError } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { default: AsobiRoute } = await import("../apps/client/dist/types/app/routes/asobi.js");

const { inputs, copy } = asobiCompose;
const near = { age: "3歳児", place: "保育室", group_size: "20人" };
const filled = { ...blankTextInputs(inputs), ...near };

test("保育あそび提案の画面：名前と診断名を書かないように、具合が悪い子や水の遊びは人が先に決めるように案内する", () => {
  const { lede, notice } = AsobiRoute().props;
  assert.match(lede, /3つの遊びと安全の注意の下書き/u);
  assert.match(notice.details, /^安全の注意は、すべての危険を書いたものではありません。遊ぶ前に、.*アレルギー、子どもの体調を、人が確認してください。/u);
  assert.match(notice.details, /具合が悪い子やけがをした子がいるときは、遊びより先に園の決まりの対応を/u);
  assert.match(notice.details, /頭を打った、息が苦しそう、けいれんしている、ぐったりしているときは、遊びの案をつくらず、すぐに119番や保護者への連絡など、園の決まりの対応を/u);
  assert.match(notice.details, /水を使う遊びは、見守るだけの職員を決められるときだけに/u);
  assert.match(notice.details, /全体の「コピー」と園内共有には、「安全の注意」も入ります。「定番の遊びをコピー」のように1つずつコピーすると、「安全の注意」は入りません。/u);
  assert.match(inputs.age.hint, /「1〜3歳児」のように、下の年齢から.*まだ歩かない子/u);
  assert.match(inputs.aim.hint, /アレルギーは「牛乳のアレルギーの子がいる」のように、何のアレルギーかだけを.*子どもの名前と、病気や障害の診断名は書かないでください。/u);
  assert.match(copy.privacyNotice, /子どもの名前や診断名など不要な個人情報/u);
});

test("保育あそび提案の画面：下書きと再生成の案内は、下書きに出る言葉で、直した遊びと安全の注意の食い違いを知らせる", () => {
  const cares = `「${TEXT_FIELD_LABELS.asobi.safety_notes}」`;
  assert.ok(copy.run.draft.includes(`「${ASOBI_MISSING_TOOL_MARK}」の物は、用意できるかを`));
  assert.ok(inputs.tools.hint.includes(`「${ASOBI_MISSING_TOOL_MARK}」と付きます。道具を使わないときは「なし」と書いて`));
  assert.ok(copy.run.draft.includes(`遊びを直したら、${cares}も直してください。`));
  assert.ok(copy.generateNote.includes(`直した遊びが残ったときは、${cares}がその遊びに合っているかを確かめてください。`));
  assert.ok(copy.generateNote.includes(`${cares}を直していたときは、前の遊びの注意が残ります。「AIが生成した原文」を開いて新しい${cares}と見くらべ、新しい遊びに合うように直してください。`));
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
