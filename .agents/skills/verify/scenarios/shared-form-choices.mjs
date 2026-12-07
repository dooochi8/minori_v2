export const feature = "ai-compose";
export const screens = ["shared-form"];

const WIDTHS = Object.freeze([1280, 320]);
const MIN_TARGET_HEIGHT = 44;

function measureChoices(page, fieldset) {
  return page.locator(fieldset).evaluate((element) => {
    const style = getComputedStyle(element);
    const innerRight = element.getBoundingClientRect().right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    return [...element.querySelectorAll("label")].map((label) => {
      const textNodes = [...label.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "");
      const lineTops = new Set(textNodes.flatMap((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top));
      }));
      const box = label.getBoundingClientRect();
      return { text: label.textContent.trim(), lines: lineTops.size, height: Math.round(box.height), overflow: Math.round(box.right - innerRight) };
    });
  });
}

async function checkChoices({ page, step, expect }, { fieldset, name, count, width }) {
  const choices = await measureChoices(page, fieldset);
  expect(choices.length === count, `${name}の選択肢が${choices.length}件`);
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const problems = [
    ...choices.flatMap((choice) => [
      ...(choice.lines === 1 ? [] : [`「${choice.text}」が${choice.lines}行に折れている`]),
      ...(choice.height >= MIN_TARGET_HEIGHT ? [] : [`「${choice.text}」の押せる高さが${choice.height}px`]),
      ...(choice.overflow <= 0 ? [] : [`「${choice.text}」が枠から${choice.overflow}pxはみ出している`]),
    ]),
    ...(pageOverflow <= 0 ? [] : [`画面が横に${pageOverflow}pxはみ出している`]),
  ];
  expect(problems.length === 0, problems.join("、"));
  await step(`幅 ${width}px：${name}の選択肢（${choices.map((choice) => choice.text).join("・")}）が1行で枠に収まり、高さ${MIN_TARGET_HEIGHT}px以上`, { screen: "shared-form" });
}

export default async function sharedFormChoices(context) {
  const { page } = context;
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ai/shared-form");
    await page.getByRole("heading", { name: "フォームの共通画面", exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await checkChoices(context, { fieldset: ".shared-form-samples", name: "合成結果", count: 4, width });

    await page.getByLabel("入力").fill("園だよりの文案");
    await page.getByRole("button", { name: "確認へ進む" }).click();
    await page.getByRole("button", { name: "確認して続ける" }).click();
    await page.getByText("共有する範囲", { exact: true }).waitFor();
    await checkChoices(context, { fieldset: ".shared-form-share", name: "下書きの後、共有する範囲", count: 2, width });
  }
}
