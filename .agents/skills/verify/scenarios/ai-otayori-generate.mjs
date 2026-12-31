import { isDeepStrictEqual } from "node:util";

import { openTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "otayori", "runs", "run", "seisaku", "shared", "shared-artifact"];

const LABELS = ["題名", "本文", "日時・場所・持ち物のまとめ", "出す前に確かめること"];
const [TITLE, BODY, DETAILS, CHECKS] = LABELS;
const GENERATED = "秋の遠足のお知らせ";
const WRITTEN_TITLE = "秋の遠足に出かけます";
const EDITED = "10月16日に、ひだまり公園へ秋の遠足に出かけます。";
const LETTER_TEXT = `${WRITTEN_TITLE}\n\n${EDITED}`;
const LETTER = { letter_type: "行事・事務の案内", message: "秋の遠足でどんぐり拾いをする。雨の日は次の日に延ばす。", audience: "園全体", season: "10月", date_time: "10月16日 9時集合", place: "ひだまり公園", belongings: "お弁当、水筒" };
const EVENT_INPUTS = ["#otayori-date-time", "#otayori-place", "#otayori-belongings"];
const PAIRS = [["#otayori-date-time", "#otayori-place"], ["#otayori-audience", "#otayori-season"]];
const PAIR_WIDTHS = [1280, 1000, 800];
const OTAYORI = { id: "otayori", name: "お便り", heading: "お便りをつくる", labels: LABELS, generateButton: "お便りを生成", regenerateButton: "お便りを再生成" };

async function generatedOriginal(page) {
  const original = page.locator("details", { has: page.getByText("AIが生成した原文（4項目）", { exact: true }) });
  const textOf = (label) => original.locator("div", { has: page.getByRole("heading", { name: label, exact: true, includeHidden: true }) }).locator("pre").textContent();
  return new Map(await Promise.all(LABELS.map(async (label) => [label, await textOf(label)])));
}

async function misalignedPairs(page) {
  const original = page.viewportSize();
  const problems = [];
  for (const width of PAIR_WIDTHS) {
    await page.setViewportSize({ width, height: original.height });
    for (const pair of PAIRS) {
      const [left, right] = await Promise.all(pair.map((selector) => page.locator(selector).boundingBox()));
      const sideBySide = right.x >= left.x + left.width;
      if (sideBySide && (Math.abs(left.y - right.y) > 1 || Math.abs(left.height - right.height) > 1)) problems.push(`幅${width} ${pair.join(" と ")}: 上端 ${left.y} と ${right.y}、高さ ${left.height} と ${right.height}`);
    }
  }
  await page.setViewportSize(original);
  return problems;
}

export default async function aiOtayoriGenerate(drive) {
  const { page, step, expect } = drive;
  const app = await openTextApp(drive, OTAYORI);
  const { editor, draftField, waitDraft, currentRunId } = app;
  await app.stopsWhenBlank("種類を選んでください。");

  const letterType = page.getByRole("combobox", { name: /^種類/u });
  const eventInputs = page.locator(EVENT_INPUTS.join(","));
  await letterType.selectOption("日々の様子");
  expect(await eventInputs.count() === 0, "「日々の様子」では日時・場所・持ち物の欄を出さないはず");
  await step("otayori › 種類「日々の様子」→ 日時・場所・持ち物の欄は出ない", { screen: "otayori" });

  await app.fill();
  expect(await eventInputs.count() === EVENT_INPUTS.length, "「行事・事務の案内」では日時・場所・持ち物の欄を出すはず");
  await step("otayori › 種類「行事・事務の案内」→ 日時・場所・持ち物の欄に入力する", { screen: "otayori" });
  const misaligned = await misalignedPairs(page);
  expect(misaligned.length === 0, `横に並ぶ欄の上端と高さが揃うはず:\n${misaligned.join("\n")}`);
  const writtenTitle = page.getByRole("textbox", { name: TITLE, exact: true });
  await writtenTitle.fill(WRITTEN_TITLE);
  expect(await writtenTitle.inputValue() === WRITTEN_TITLE, "生成の前に題名を書けるはず");
  await step("otayori › 生成の前に「題名」だけを自分で書く", { screen: "otayori" });
  const firstInput = await app.generate();
  expect(isDeepStrictEqual(firstInput, LETTER), `送る入力は画面に出ている7つの欄のはず: ${JSON.stringify(firstInput)}`);
  const firstRunId = currentRunId();
  const generated = await generatedOriginal(page);
  expect(generated.get(TITLE) === GENERATED, `AIの原文に合成の題名が出るはず: ${generated.get(TITLE)}`);
  const expectDraft = async (expected) => {
    for (const label of LABELS) expect(await draftField(label).inputValue() === expected[label], `下書きの「${label}」が違う: ${await draftField(label).inputValue()}`);
  };
  const firstDraft = { ...Object.fromEntries(generated), [TITLE]: WRITTEN_TITLE };
  await expectDraft(firstDraft);
  await step("otayori › ボタン「お便りを生成」→ 自分で書いた題名と、AIの本文・まとめ・出す前に確かめることの下書き", { screen: "otayori" });

  await app.edit(BODY, EDITED, 2);

  await letterType.selectOption("日々の様子");
  const secondInput = await app.regenerate();
  const { date_time: _dateTime, place: _place, belongings: _belongings, ...shown } = LETTER;
  expect(isDeepStrictEqual(secondInput, { ...shown, letter_type: "日々の様子" }), `隠れた日時・場所・持ち物は送らないはず: ${JSON.stringify(secondInput)}`);
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  await expectDraft({ ...firstDraft, [BODY]: EDITED });
  await step("otayori › 種類を「日々の様子」に変えて「お便りを再生成」→ 隠れた欄は送らず、直した題名と本文が残る", { screen: "otayori" });

  await draftField(DETAILS).fill("");
  await waitDraft(2);
  await app.copyWith(`${DETAILS}をコピー`);
  expect(await editor.getByRole("alert").count() === 0, `空の「${DETAILS}」をコピーしても編集欄を止めないはず: ${await editor.textContent()}`);
  await step(`otayori › 「${DETAILS}」を空にして「${DETAILS}をコピー」→ エラーにならない`, { screen: "otayori" });

  await app.saveVersion();
  const copied = await app.copyWith("コピー");
  expect(copied === LETTER_TEXT, `保護者へ渡す題名と本文だけがコピーされるはず: ${copied}`);
  expect(!copied.includes(await draftField(CHECKS).inputValue()), `「${CHECKS}」はコピーに入れないはず: ${copied}`);
  await step("otayori › ボタン「コピー」→ 題名と本文だけをコピーし、出す前に確かめることは入れない", { screen: "otayori" });

  await app.shareInGarden({ includes: EDITED, terms: [TITLE, BODY, CHECKS] });

  await page.getByRole("link", { name: "園の共有", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("list", { name: "園の共有一覧" }).getByRole("link").first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
  const copyShared = page.getByRole("button", { name: "お便りをコピー", exact: true });
  await copyShared.click();
  await page.getByText("お便りをコピーしました。", { exact: true }).waitFor();
  const copiedShare = await app.copied();
  expect(copiedShare === LETTER_TEXT, `共有からも、保護者へ渡す題名と本文だけがコピーされるはず: ${copiedShare}`);
  await step("shared-artifact › ボタン「お便りをコピー」→ 出す前に確かめることを入れずにコピー", { screen: "shared-artifact" });
  await page.getByRole("button", { name: "共有を解除", exact: true }).click();
  await page.getByRole("button", { name: "解除する", exact: true }).click();
  await page.getByRole("heading", { name: "共有を解除しました", exact: true }).waitFor();

  await app.leavesOtherAppBlank();
  await app.listsOwnRuns(2);
  await app.returnsFromResult({ runId: firstRunId, generated: GENERATED, revision: 2, label: BODY, value: EDITED });
  app.sentNothingOutside();
}
