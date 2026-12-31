import { isDeepStrictEqual } from "node:util";

import { misalignedPairs } from "./support/aligned-pairs.mjs";
import { withTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "hiyari", "runs", "run", "seisaku", "shared", "shared-artifact"];

const LABELS = ["概要", "経緯", "考えられる原因：環境", "考えられる原因：人の動き", "考えられる原因：手順", "再発を防ぐ手立て", "報告の前に確かめること"];
const COURSE = "経緯";
const CHECKS = "報告の前に確かめること";
const GENERATED = "ボールを追いかけてブランコの前を横切り";
const EDITED = "1. ブランコの前を、ボールを追いかけた子どもが横切りました。\n2. 近くにいた職員が、声をかけて止めました。";
const NEAR_MISS = {
  occurred_at: "6月12日 10時20分ごろ",
  place: "園庭のブランコの前",
  situation: "ブランコをこいでいる子どもの前を、ボールを追いかけた別の子どもが横切り、ぶつかりそうになった。",
  injury: "けがなし",
  children: "4歳児2人",
  response: "近くにいた職員が声をかけて止め、2人にけががないかを見た。",
};
const INJURIES = ["選んでください", "けがなし", "けがあり", "まだ分からない"];
const HIYARI = { id: "hiyari", name: "ヒヤリハット報告", heading: "ヒヤリハットの報告をつくる", labels: LABELS, generateButton: "報告の下書きを生成", regenerateButton: "報告の下書きを再生成" };

export default async function aiHiyariGenerate(drive) {
  const { page, step, expect } = drive;
  await withTextApp(drive, HIYARI, async (app) => {
    const { draftField, currentRunId } = app;
    await app.stopsWhenBlank("起きた日時を入力してください。");

    const injury = page.getByRole("combobox", { name: /^けがの有無/u });
    const injuries = await injury.getByRole("option").allTextContents();
    expect(isDeepStrictEqual(injuries, INJURIES), `けがの有無は決めた3つだけのはず: ${injuries.join("、")}`);

    await app.fill();
    const misaligned = await misalignedPairs(page, [["#hiyari-occurred-at", "#hiyari-place"], ["#hiyari-injury", "#hiyari-children"]]);
    expect(misaligned.length === 0, `横に並ぶ欄の上端と高さが揃うはず:\n${misaligned.join("\n")}`);

    await injury.selectOption("");
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByText("けがの有無を選んでください。", { exact: true }).waitFor();
    await step("hiyari › けがの有無を選ばずに「確認へ進む」→「けがの有無を選んでください。」と伝えて止まる", { screen: "hiyari" });
    await injury.selectOption(NEAR_MISS.injury);

    const firstInput = await app.generate();
    expect(isDeepStrictEqual(firstInput, NEAR_MISS), `送る入力は画面の6つの欄だけのはず: ${JSON.stringify(firstInput)}`);
    const firstRunId = currentRunId();
    const generatedCourse = await draftField(COURSE).inputValue();
    expect(generatedCourse.includes(GENERATED), `下書きに合成の経緯が出るはず: ${generatedCourse}`);
    for (const label of LABELS) expect((await draftField(label).inputValue()).length > 0, `「${label}」が空`);
    await step("hiyari › ボタン「報告の下書きを生成」→ 概要・経緯・3つに分けた原因・手立て・確かめることの下書き", { screen: "hiyari" });

    await app.edit(COURSE, EDITED, 2);

    await page.getByRole("textbox", { name: /^子どもの年齢と人数/u }).fill("");
    await page.getByRole("textbox", { name: /^その場でしたこと/u }).fill("");
    const secondInput = await app.regenerate();
    const { children: _children, response: _response, ...required } = NEAR_MISS;
    expect(isDeepStrictEqual(secondInput, required), `空にした任意の欄は送らないはず: ${JSON.stringify(secondInput)}`);
    expect(await draftField(COURSE).inputValue() === EDITED, `再生成しても直した経緯が残るはず: ${await draftField(COURSE).inputValue()}`);
    await step("hiyari › 任意の欄を空にして「報告の下書きを再生成」→ 直した経緯が残る", { screen: "hiyari" });

    await app.saveVersion();
    const handedOver = [];
    for (const label of LABELS.filter((name) => name !== CHECKS)) handedOver.push(`■${label}\n${await draftField(label).inputValue()}`);
    const report = handedOver.join("\n\n");
    const copied = await app.copyWith("コピー");
    expect(copied === report, `直した経緯を含む6項目が、見出しつきで画面の順にコピーされるはず: ${copied}`);
    expect(!copied.includes(await draftField(CHECKS).inputValue()), `「${CHECKS}」はコピーに入れないはず: ${copied}`);
    await step(`hiyari › ボタン「コピー」→ 6項目を見出しつきでコピーし、${CHECKS}は入れない`, { screen: "hiyari" });

    await app.shareInGarden({ includes: EDITED });
    await app.copiesFromShare({ button: "ヒヤリハット報告をコピー", text: report, leavesOut: CHECKS });
    await app.revokesShare();

    await app.leavesOtherAppBlank();
    await app.listsOwnRuns(2);
    await app.returnsFromResult({ runId: firstRunId, generated: GENERATED, revision: 2, label: COURSE, value: EDITED });
  });
}
