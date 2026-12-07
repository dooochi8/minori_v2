export const feature = "ai-compose";
export const screens = ["settings", "mail", "image-prep", "members", "home"];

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
    return { background: style.backgroundColor, color: style.color, opacity: style.opacity, cursor: style.cursor, outline: style.outlineStyle };
  });
}

const PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";

function nextFrames(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function transformWhilePressed(page, expect, locator, name, expected) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try {
    await nextFrames(page);
    const handle = await locator.elementHandle();
    await page
      .waitForFunction(([element, value]) => getComputedStyle(element).transform === value, [handle, expected], { timeout: 2000 })
      .catch(() => undefined)
      .finally(() => handle.dispose());
    await nextFrames(page);
    return await locator.evaluate((element) => ({ active: element.matches(":active"), transform: getComputedStyle(element).transform }));
  } finally {
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
}

async function expectPressTransform(page, expect, locator, name, expected) {
  const pressed = await transformWhilePressed(page, expect, locator, name, expected);
  expect(pressed.active, `${name} を押している間に :active にならない`);
  expect(pressed.transform === expected, `${name} を押している間の transform が ${expected} にならない: ${pressed.transform}`);
}

export default async function disabledButtons({ page, run, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await page.emulateMedia({ reducedMotion: "no-preference" });

  const expectDisabledLook = (name, disabled, enabled) => {
    expect(disabled.opacity === "1", `${name}: 透明度で薄めず不透明のはず: ${disabled.opacity}`);
    expect(disabled.cursor === "not-allowed", `${name}: カーソルが押せない表示でない: ${disabled.cursor}`);
    expect(disabled.outline === "dashed", `${name}: 押せるボタンにない破線の輪郭がない: ${disabled.outline}`);
    expect(disabled.background !== enabled.background, `${name}: 押せる主ボタンと同じ面の色: ${disabled.background}`);
    const ratio = contrast(channels(disabled.color), channels(disabled.background));
    expect(ratio >= 4.5, `${name}: 文字と面のコントラストが ${ratio.toFixed(2)}:1`);
    return ratio;
  };

  for (const [themeIndex, theme] of THEMES.entries()) {
    const checkPress = themeIndex === 0;
    await page.goto("/settings");
    await page.getByRole("radio", { name: new RegExp(`^${theme.label}`, "u") }).check();
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme.value);
    await step(`settings › ラジオ「${theme.label}」を選ぶ`, { screen: "settings", fullPage: false });

    await page.goto("/ai/mail");
    await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
    await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
    await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    const proceed = page.getByRole("button", { name: "確認へ進む", exact: true });
    const primaryLook = await look(proceed);
    if (checkPress) {
      await expectPressTransform(page, expect, proceed, "mail › 押せる部品ボタン「確認へ進む」", PRESSED);
    }
    const generateName = run.synthetic ? "返信文面を生成" : "返信文面を生成（準備中）";
    const generate = page.getByRole("button", { name: generateName, exact: true });
    if (run.synthetic) {
      expect(await generate.isDisabled(), "確認の前は生成ボタンを押せないはず");
    } else {
      await proceed.click();
      await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
      await page.getByRole("heading", { name: "この機能はまだ公開されていません", exact: true }).waitFor();
      expect(await generate.isDisabled(), "生成できない環境では生成ボタンを押せないはず");
    }
    const mailRatio = expectDisabledLook(`${theme.label} mail › ${generateName}`, await look(generate), primaryLook);
    await generate.scrollIntoViewIfNeeded();
    const mailState = run.synthetic ? "確認の前" : "生成できない環境で確認したあと";
    await step(`${theme.label}: mail › ${mailState}のボタン「${generateName}」→ 灰色の面と破線の輪郭、文字と面 ${mailRatio.toFixed(2)}:1、押せる主ボタンと別の色`, { screen: "mail", fullPage: false });
    if (checkPress) {
      await expectPressTransform(page, expect, generate, `無効な mail › ボタン「${generateName}」`, "none");
      await step(`${theme.label}: mail › 押せる「確認へ進む」は押している間 scale(0.97)、無効な「${generateName}」は押しても縮まない`, { screen: "mail", fullPage: false });
    }

    await page.goto("/image-prep");
    await page.getByRole("heading", { name: "画像を準備する", exact: true }).waitFor();
    const upload = page.getByRole("button", { name: "この園へアップロード", exact: true });
    const clear = page.getByRole("button", { name: "選択を解除", exact: true });
    expect(await upload.isDisabled(), "画像を選ぶ前はアップロードできないはず");
    expect(await clear.isDisabled(), "画像を選ぶ前は選択を解除できないはず");
    const uploadRatio = expectDisabledLook(`${theme.label} image-prep › この園へアップロード`, await look(upload), primaryLook);
    const clearRatio = expectDisabledLook(`${theme.label} image-prep › 選択を解除`, await look(clear), primaryLook);
    await upload.scrollIntoViewIfNeeded();
    await step(`${theme.label}: image-prep › 画像を選ぶ前の「この園へアップロード」${uploadRatio.toFixed(2)}:1・「選択を解除」${clearRatio.toFixed(2)}:1 → どちらも灰色の面と破線の輪郭`, { screen: "image-prep", fullPage: false });

    await page.goto("/members");
    const exit = page.getByRole("button", { name: "退会", exact: true });
    await exit.waitFor();
    expect(await exit.isDisabled(), "園で唯一の owner は退会できないはず");
    const exitRatio = expectDisabledLook(`${theme.label} members › 退会`, await look(exit), primaryLook);
    await exit.scrollIntoViewIfNeeded();
    await step(`${theme.label}: members › 唯一の owner の「退会」${exitRatio.toFixed(2)}:1 → 危険色ではなく灰色の面と破線の輪郭`, { screen: "members", fullPage: false });
    if (checkPress) {
      await expectPressTransform(page, expect, exit, "無効な members › ボタン「退会」", "none");
      await step(`${theme.label}: members › 無効な「退会」は押しても縮まない`, { screen: "members", fullPage: false });
    }

    await page.goto("/");
    await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
    const comingSoon = page.getByRole("button", { name: "準備中", exact: true });
    const comingSoonCount = await comingSoon.count();
    if (comingSoonCount > 0) {
      const first = comingSoon.first();
      const soonRatio = expectDisabledLook(`${theme.label} home › 準備中`, await look(first), primaryLook);
      await first.scrollIntoViewIfNeeded();
      await step(`${theme.label}: home › AI App カードの「準備中」${comingSoonCount}件 ${soonRatio.toFixed(2)}:1 → 灰色の面と破線の輪郭`, { screen: "home", fullPage: false });
    } else {
      await step(`${theme.label}: home › 「準備中」のカードがないため、ホームの無効なボタンは確かめていない`, { screen: "home", fullPage: false });
    }
  }

  await page.goto("/settings");
  await page.getByRole("radio", { name: /^ライト/u }).check();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
}
