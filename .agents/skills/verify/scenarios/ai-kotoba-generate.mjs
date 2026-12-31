import { isDeepStrictEqual } from "node:util";

import { openTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "kotoba", "runs", "run", "seisaku"];

const LABELS = ["短く伝える言い方", "気持ちを受け止めて選んでもらう言い方", "楽しく誘う言い方", "声をかけるときのポイント"];
const [SHORT_PHRASE] = LABELS;
const GENERATED = "靴をはこうね。";
const EDITED = "靴をはいて、お外へ行こうね。";
const KOTOBA = { id: "kotoba", name: "モンテ流言葉変換", heading: "言葉をモンテ流に変える", labels: LABELS, generateButton: "言い方を生成", regenerateButton: "言い方を再生成" };

export default async function aiKotobaGenerate(drive) {
  const { page, step, expect } = drive;
  const app = await openTextApp(drive, KOTOBA);
  const { editor, draftField, currentRunId } = app;
  await app.stopsWhenBlank("言いたくなった言葉や困っている状況を入力してください。");

  await app.fill();
  const firstInput = await app.generate();
  expect(isDeepStrictEqual(firstInput, { situation: "早く靴をはいて！", age: "3歳" }), `送る入力は言葉と年齢だけのはず: ${JSON.stringify(firstInput)}`);
  const firstRunId = currentRunId();
  expect(await draftField(SHORT_PHRASE).inputValue() === GENERATED, `下書きに合成の言い方が出るはず: ${await draftField(SHORT_PHRASE).inputValue()}`);
  for (const label of LABELS) expect((await draftField(label).inputValue()).length > 0, `「${label}」が空`);
  await step("kotoba › ボタン「言い方を生成」→ 3つの言い方とポイントの下書き", { screen: "kotoba" });

  await app.edit(SHORT_PHRASE, EDITED, 2);

  await page.getByRole("textbox", { name: /^年齢/u }).fill("");
  const secondInput = await app.regenerate();
  expect(isDeepStrictEqual(secondInput, { situation: "早く靴をはいて！" }), `年齢を消したら年齢を送らないはず: ${JSON.stringify(secondInput)}`);
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  expect(await draftField(SHORT_PHRASE).inputValue() === EDITED, `再生成しても直した言い方が残るはず: ${await draftField(SHORT_PHRASE).inputValue()}`);
  await step("kotoba › 年齢を消して「言い方を再生成」→ 直した言い方が残る", { screen: "kotoba" });

  await app.saveVersion();
  const copied = await app.copyWith(`${SHORT_PHRASE}をコピー`);
  expect(copied === EDITED, `直した言い方だけがコピーされるはず: ${copied}`);
  await step("kotoba › ボタン「短く伝える言い方をコピー」→ その項目だけをコピー", { screen: "kotoba" });

  const shared = await app.shareInGarden({ includes: EDITED });
  await editor.getByRole("button", { name: "共有を解除", exact: true }).click();
  await shared.waitFor({ state: "detached" });

  await app.leavesOtherAppBlank();
  await app.listsOwnRuns(2);
  await app.returnsFromResult({ runId: firstRunId, generated: GENERATED, revision: 2, label: SHORT_PHRASE, value: EDITED });
  app.sentNothingOutside();
}
