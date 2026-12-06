export const feature = "ai-compose";
export const screens = ["settings", "mail", "image-prep"];

const THEMES = Object.freeze([
  { label: "ライト", value: "light" },
  { label: "ダーク", value: "dark" },
]);

function luminance([red, green, blue]) {
  const linear = [red, green, blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function channels(color) {
  return (color.match(/\d+(?:\.\d+)?/gu) ?? []).slice(0, 3).map(Number);
}

async function look(locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, color: style.color, opacity: style.opacity, cursor: style.cursor };
  });
}

export default async function disabledButtons({ page, run, step, login, account, options, expect }) {
  expect(!run.synthetic, "生成できない環境の表示を見るため、--synthetic なしの run で実行する");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const expectDisabledLook = (name, disabled, enabled) => {
    expect(disabled.opacity === "1", `${name}: 透明度で薄めず不透明のはず: ${disabled.opacity}`);
    expect(disabled.cursor === "not-allowed" || disabled.cursor === "wait", `${name}: カーソルが押せない表示でない: ${disabled.cursor}`);
    expect(disabled.background !== enabled.background, `${name}: 押せる主ボタンと同じ面の色: ${disabled.background}`);
    const ratio = contrast(channels(disabled.color), channels(disabled.background));
    expect(ratio >= 4.5, `${name}: 文字と面のコントラストが ${ratio.toFixed(2)}:1`);
    return ratio;
  };

  for (const theme of THEMES) {
    await page.goto("/settings");
    await page.getByRole("radio", { name: new RegExp(`^${theme.label}`, "u") }).check();
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme.value);
    await step(`settings › ラジオ「${theme.label}」を選ぶ`, { screen: "settings", fullPage: false });

    await page.goto("/ai/mail");
    await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
    await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
    await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    const proceed = page.getByRole("button", { name: "確認へ進む", exact: true });
    const enabledPrimary = await look(proceed);
    await proceed.click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.getByRole("heading", { name: "この機能はまだ公開されていません", exact: true }).waitFor();
    const generate = page.getByRole("button", { name: "返信文面を生成（準備中）", exact: true });
    expect(await generate.isDisabled(), "生成できない環境では生成ボタンを押せないはず");
    const mailRatio = expectDisabledLook(`${theme.label} mail › 返信文面を生成（準備中）`, await look(generate), enabledPrimary);
    await generate.scrollIntoViewIfNeeded();
    await step(`${theme.label}: mail › ボタン「返信文面を生成（準備中）」→ 灰色の面と輪郭、文字と面 ${mailRatio.toFixed(2)}:1、押せる主ボタンと別の色`, { screen: "mail", fullPage: false });

    await page.goto("/image-prep");
    await page.getByRole("heading", { name: "画像を準備する", exact: true }).waitFor();
    const upload = page.getByRole("button", { name: "この園へアップロード", exact: true });
    const clear = page.getByRole("button", { name: "選択を解除", exact: true });
    expect(await upload.isDisabled(), "画像を選ぶ前はアップロードできないはず");
    expect(await clear.isDisabled(), "画像を選ぶ前は選択を解除できないはず");
    const uploadRatio = expectDisabledLook(`${theme.label} image-prep › この園へアップロード`, await look(upload), enabledPrimary);
    const clearRatio = expectDisabledLook(`${theme.label} image-prep › 選択を解除`, await look(clear), enabledPrimary);
    await upload.scrollIntoViewIfNeeded();
    await step(`${theme.label}: image-prep › 画像を選ぶ前の「この園へアップロード」${uploadRatio.toFixed(2)}:1・「選択を解除」${clearRatio.toFixed(2)}:1 → どちらも灰色の無効表示`, { screen: "image-prep", fullPage: false });
  }
}
