import { isDeepStrictEqual } from "node:util";

import { misalignedPairs } from "./support/aligned-pairs.mjs";
import { withTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "denwa", "runs", "run", "seisaku"];

const LABELS = ["最初のひとこと", "話す順の台本", "聞かれそうなことと答え方", "その場で約束せず持ち帰ること"];
const [OPENING, SCRIPT, ANSWERS, FOLLOW_UPS] = LABELS;
const GENERATED = "右ひざをすりむきました。";
const EDITED = "1. 10時半ごろ、園庭で転び、右ひざをすりむきました。\n2. 水で洗い、ばんそうこうを貼りました。\n3. 気になることはありますか。";
const CALL = {
  purpose: "園庭で転んで、ひざをすりむいたことの報告",
  facts: "10時半ごろ、園庭で走っていて転んだ。右ひざをすりむいた。水で洗って、ばんそうこうを貼った。",
  parent_state: "心配している",
  avoid: "「たいしたことはない」という言い方",
};
const STATES = ["指定なし", "心配している", "忙しい", "話を聞いてほしい", "強い口調", "反応が少ない", "協力的"];
const DENWA = { id: "denwa", name: "保護者電話対応", heading: "電話の台本をつくる", labels: LABELS, generateButton: "電話の台本を生成", regenerateButton: "電話の台本を再生成" };

export default async function aiDenwaGenerate(drive) {
  const { page, step, expect } = drive;
  await withTextApp(drive, DENWA, async (app) => {
    const { editor, draftField, currentRunId } = app;
    await app.stopsWhenBlank("電話の用件を入力してください。");

    const parentState = page.getByRole("combobox", { name: /^保護者の様子/u });
    const states = await parentState.getByRole("option").allTextContents();
    expect(isDeepStrictEqual(states, STATES), `保護者の様子は決めた6つだけのはず: ${states.join("、")}`);

    await app.fill();
    const misaligned = await misalignedPairs(page, [["#denwa-parent-state", "#denwa-avoid"]]);
    expect(misaligned.length === 0, `横に並ぶ欄の上端と高さが揃うはず:\n${misaligned.join("\n")}`);
    const firstInput = await app.generate();
    expect(isDeepStrictEqual(firstInput, CALL), `送る入力は画面の4つの欄だけのはず: ${JSON.stringify(firstInput)}`);
    const firstRunId = currentRunId();
    const generatedScript = await draftField(SCRIPT).inputValue();
    expect(generatedScript.includes(GENERATED), `下書きに合成の台本が出るはず: ${generatedScript}`);
    for (const label of LABELS) expect((await draftField(label).inputValue()).length > 0, `「${label}」が空`);
    await step("denwa › ボタン「電話の台本を生成」→ ひとこと・台本・答え方・持ち帰ることの下書き", { screen: "denwa" });

    await app.edit(SCRIPT, EDITED, 2);

    await parentState.selectOption("");
    await page.getByRole("textbox", { name: /^避けたいこと/u }).fill("");
    const secondInput = await app.regenerate();
    expect(isDeepStrictEqual(secondInput, { purpose: CALL.purpose, facts: CALL.facts }), `選ばない様子と空の避けたいことは送らないはず: ${JSON.stringify(secondInput)}`);
    expect(await draftField(SCRIPT).inputValue() === EDITED, `再生成しても直した台本が残るはず: ${await draftField(SCRIPT).inputValue()}`);
    await step("denwa › 任意の欄を空にして「電話の台本を再生成」→ 直した台本が残る", { screen: "denwa" });

    await app.saveVersion();
    const drafted = await Promise.all([OPENING, SCRIPT, ANSWERS, FOLLOW_UPS].map((label) => draftField(label).inputValue()));
    const copied = await app.copyWith("コピー");
    expect(copied === drafted.join("\n\n"), `直した台本を含む4項目が、画面の順にコピーされるはず: ${copied}`);
    await step("denwa › ボタン「コピー」→ 4項目を画面の順にコピー", { screen: "denwa" });

    const shared = await app.shareInGarden({ includes: EDITED });
    await editor.getByRole("button", { name: "共有を解除", exact: true }).click();
    await shared.waitFor({ state: "detached" });

    await app.leavesOtherAppBlank();
    await app.listsOwnRuns(2);
    await app.returnsFromResult({ runId: firstRunId, generated: GENERATED, revision: 2, label: SCRIPT, value: EDITED });
  });
}
