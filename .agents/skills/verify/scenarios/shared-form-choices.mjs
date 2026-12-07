export const feature = "ai-compose";
export const screens = ["shared-form"];

export const WIDTHS = Object.freeze([1280, 320]);
const MIN_TARGET_HEIGHT = 44;

function measureChoices(page, fieldset) {
  return page.locator(fieldset).evaluate((element) => [...element.querySelectorAll("label")].map((label) => {
    const textNodes = [...label.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "");
    const lineTops = new Set(textNodes.flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top));
    }));
    return { text: label.textContent.trim(), lines: lineTops.size, height: Math.round(label.getBoundingClientRect().height) };
  }));
}

function choiceProblems(choices) {
  return choices.flatMap((choice) => [
    ...(choice.lines === 1 ? [] : [`「${choice.text}」が${choice.lines}行に折れている`]),
    ...(choice.height >= MIN_TARGET_HEIGHT ? [] : [`「${choice.text}」の押せる高さが${choice.height}px`]),
  ]);
}

export default async function sharedFormChoices({ page, step, expect }) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ai/shared-form");
    await page.getByRole("heading", { name: "フォームの共通画面", exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const samples = await measureChoices(page, ".shared-form-samples");
    expect(samples.length === 4, `合成結果の選択肢が${samples.length}件`);
    const sampleProblems = choiceProblems(samples);
    expect(sampleProblems.length === 0, sampleProblems.join("、"));
    await step(`幅 ${width}px：合成結果の選択肢（${samples.map((choice) => choice.text).join("・")}）が1行で、高さ${Math.min(...samples.map((choice) => choice.height))}px以上`, { screen: "shared-form" });

    await page.getByLabel("入力").fill("園だよりの文案");
    await page.getByRole("button", { name: "確認へ進む" }).click();
    await page.getByRole("button", { name: "確認して続ける" }).click();
    await page.getByText("共有する範囲", { exact: true }).waitFor();
    const share = await measureChoices(page, ".shared-form-share");
    expect(share.length === 2, `共有する範囲の選択肢が${share.length}件`);
    const shareProblems = choiceProblems(share);
    expect(shareProblems.length === 0, shareProblems.join("、"));
    await step(`幅 ${width}px：下書きの後、共有する範囲の選択肢（${share.map((choice) => choice.text).join("・")}）が1行で、高さ${Math.min(...share.map((choice) => choice.height))}px以上`, { screen: "shared-form" });
  }
}
