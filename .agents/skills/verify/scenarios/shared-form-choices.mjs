export const feature = "ai-compose";
export const screens = ["shared-form"];

const WIDTHS = Object.freeze([1280, 320]);
const MAX_RADIO_WIDTH = 24;

async function measureChoices(fieldset) {
  return fieldset.locator("label").evaluateAll((labels) => labels.map((label) => {
    const input = label.querySelector("input");
    const lineHeight = Number.parseFloat(getComputedStyle(label).lineHeight) || Number.parseFloat(getComputedStyle(label).fontSize) * 1.5;
    return {
      text: label.textContent.trim(),
      lines: Math.round(label.getBoundingClientRect().height / lineHeight),
      inputWidth: input ? input.getBoundingClientRect().width : 0,
    };
  }));
}

function expectReadable(expect, name, choices) {
  expect(choices.length > 0, `${name}: 選択肢が見つからない`);
  for (const choice of choices) {
    expect(choice.lines === 1, `${name}:「${choice.text}」が ${choice.lines} 行に折れている`);
    expect(choice.inputWidth <= MAX_RADIO_WIDTH, `${name}:「${choice.text}」のラジオが幅 ${choice.inputWidth}px に広がっている`);
  }
}

export default async function sharedFormChoices({ page, step, expect }) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ai/shared-form");
    await page.getByRole("heading", { name: "フォームの共通画面", level: 1 }).waitFor();
    const samples = page.locator("fieldset", { has: page.getByText("画面確認用の合成結果", { exact: true }) });
    const sampleChoices = await measureChoices(samples);
    expectReadable(expect, `幅${width} 合成結果`, sampleChoices);
    await step(`幅${width}: shared-form › 合成結果の選択肢 ${sampleChoices.map((choice) => `「${choice.text}」`).join("")} → すべて1行`, { screen: "shared-form", fullPage: false });

    await page.getByLabel("入力", { exact: true }).fill("園だよりの下書き");
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    const share = page.locator("fieldset", { has: page.getByText("共有する範囲", { exact: true }) });
    await share.waitFor();
    await share.scrollIntoViewIfNeeded();
    const shareChoices = await measureChoices(share);
    expectReadable(expect, `幅${width} 共有する範囲`, shareChoices);
    await step(`幅${width}: shared-form › 共有する範囲の選択肢 ${shareChoices.map((choice) => `「${choice.text}」`).join("")} → すべて1行`, { screen: "shared-form", fullPage: false });
  }
}
