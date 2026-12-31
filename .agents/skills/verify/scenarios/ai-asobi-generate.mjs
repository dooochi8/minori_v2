import { isDeepStrictEqual } from "node:util";

import { misalignedPairs } from "./support/aligned-pairs.mjs";
import { withTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "asobi", "runs", "run", "seisaku", "shared", "shared-artifact"];

const PLAYS = ["定番の遊び", "ひと工夫した遊び", "準備なしですぐできる遊び"];
const CARES = "安全の注意";
const LABELS = [...PLAYS, CARES];
const [CLASSIC, , INSTANT] = PLAYS;
const GENERATED = "となりと手が当たらない間をあけて立ちます。";
const EDITED = "名前：新聞紙やぶり\n遊び方：\n1. 新聞紙を1人に1枚ずつ配ります。\n2. 「せーの」の声で、上から下へやぶります。\n準備：新聞紙を人数分。";
const CONDITIONS = {
  age: "3歳児",
  place: "保育室",
  group_size: "20人",
  tools: "新聞紙、ビニールテープ",
  aim: "雨で外に出られず、体を動かして発散したい",
};
const PLAY_SHAPE = /^名前：.+\n遊び方：\n(?:\d+\. .+\n)+準備：.+$/u;
const CARE_SHAPE = /^・誤飲：.+\n・転倒：.+\n・ぶつかり：.+/u;
const ASOBI = { id: "asobi", name: "保育あそび提案", heading: "遊びの案をつくる", labels: LABELS, generateButton: "遊びの案を生成", regenerateButton: "遊びの案を再生成" };

export default async function aiAsobiGenerate(drive) {
  const { page, step, expect } = drive;
  await withTextApp(drive, ASOBI, async (app) => {
    const { draftField, currentRunId } = app;
    await app.stopsWhenBlank("年齢を入力してください。");

    await app.fill();
    const misaligned = await misalignedPairs(page, [["#asobi-age", "#asobi-place"], ["#asobi-group-size", "#asobi-tools"]]);
    expect(misaligned.length === 0, `横に並ぶ欄の上端と高さが揃うはず:\n${misaligned.join("\n")}`);

    const firstInput = await app.generate();
    expect(isDeepStrictEqual(firstInput, CONDITIONS), `送る入力は画面の5つの欄だけのはず: ${JSON.stringify(firstInput)}`);
    const firstRunId = currentRunId();
    for (const label of PLAYS) {
      const play = await draftField(label).inputValue();
      expect(PLAY_SHAPE.test(play), `「${label}」は名前・遊び方・準備を持つはず: ${play}`);
    }
    expect((await draftField(CLASSIC).inputValue()).includes(GENERATED), "下書きに合成の遊びが出るはず");
    expect((await draftField(INSTANT).inputValue()).endsWith("\n準備：なし"), `「${INSTANT}」の準備は「なし」のはず`);
    const cares = await draftField(CARES).inputValue();
    expect(CARE_SHAPE.test(cares), `「${CARES}」は誤飲・転倒・ぶつかりに分かれるはず: ${cares}`);
    await step("asobi › ボタン「遊びの案を生成」→ 名前・遊び方・準備のある3つの遊びと、誤飲・転倒・ぶつかりに分けた安全の注意", { screen: "asobi" });

    await app.edit(CLASSIC, EDITED, 2);

    await page.getByRole("textbox", { name: /^使える道具/u }).fill("");
    await page.getByRole("textbox", { name: /^ねらいや今の様子/u }).fill("");
    const secondInput = await app.regenerate();
    const { tools: _tools, aim: _aim, ...required } = CONDITIONS;
    expect(isDeepStrictEqual(secondInput, required), `空にした任意の欄は送らないはず: ${JSON.stringify(secondInput)}`);
    expect(await draftField(CLASSIC).inputValue() === EDITED, `再生成しても直した遊びが残るはず: ${await draftField(CLASSIC).inputValue()}`);
    await step("asobi › 任意の欄を空にして「遊びの案を再生成」→ 直した遊びが残る", { screen: "asobi" });

    await app.saveVersion();
    const handedOver = [];
    for (const label of LABELS) handedOver.push(`■${label}\n${await draftField(label).inputValue()}`);
    const plan = handedOver.join("\n\n");
    const copied = await app.copyWith("コピー");
    expect(copied === plan, `直した遊びを含む4項目が、見出しつきで画面の順にコピーされるはず: ${copied}`);
    await step("asobi › ボタン「コピー」→ 3つの遊びと安全の注意を見出しつきでコピー", { screen: "asobi" });

    await app.shareInGarden({ includes: EDITED });
    await app.copiesFromShare({ button: "すべてコピー", copied: "すべての項目をコピー", text: plan });
    await app.revokesShare();

    await app.leavesOtherAppBlank();
    await app.listsOwnRuns(2);
    await app.returnsFromResult({ runId: firstRunId, generated: GENERATED, revision: 2, label: CLASSIC, value: EDITED });
  });
}
