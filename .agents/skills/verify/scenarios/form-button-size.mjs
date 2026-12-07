export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "nurie", "illust", "youroku", "shared-form"];

const WIDTHS = Object.freeze([1280, 320]);
const NARROW_WIDTH = 512;
const PRIMARY_MIN_HEIGHT = 48;
const PRIMARY_MIN_WIDTH = 208;
const SECONDARY_MIN_HEIGHT = 44;

const ENTRIES = Object.freeze([
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える", generate: ".mail-compose-generate" },
  { screen: "seisaku", path: "/ai/seisaku", heading: "製作レシピを整える", generate: ".seisaku-compose-generate" },
  { screen: "nurie", path: "/ai/nurie", heading: "ぬりえを整える", generate: ".nurie-compose-generate" },
  { screen: "illust", path: "/ai/illust", heading: "イラストを整える", generate: ".illust-compose-generate" },
  { screen: "youroku", path: "/ai/youroku", heading: "指導要録を整える", generate: ".youroku-compose-generate" },
]);

function measure(locator) {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const parent = element.parentElement;
    const style = getComputedStyle(parent);
    const parentInner = parent.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    return { width: Math.round(box.width), height: Math.round(box.height), parentInner: Math.round(parentInner) };
  });
}

function primaryProblems(name, size, viewport) {
  const problems = [];
  if (size.height < PRIMARY_MIN_HEIGHT) problems.push(`${name}: 主ボタンの高さが${size.height}px（${PRIMARY_MIN_HEIGHT}px以上のはず）`);
  if (viewport <= NARROW_WIDTH && size.width < size.parentInner - 1) problems.push(`${name}: 幅${viewport}pxで横幅いっぱいでない（${size.width}px / ${size.parentInner}px）`);
  if (viewport > NARROW_WIDTH && size.width < Math.min(PRIMARY_MIN_WIDTH, size.parentInner)) problems.push(`${name}: 主ボタンの幅が${size.width}px（${PRIMARY_MIN_WIDTH}px以上のはず）`);
  return problems;
}

function secondaryProblems(name, size, viewport) {
  const problems = [];
  if (size.height < SECONDARY_MIN_HEIGHT) problems.push(`${name}: 副ボタンの高さが${size.height}px（${SECONDARY_MIN_HEIGHT}px以上のはず）`);
  if (size.width >= size.parentInner - 1) problems.push(`${name}: 幅${viewport}pxで副ボタンが横幅いっぱいになっている（文字幅のはず）`);
  return problems;
}

function label(size) {
  return `${size.width}×${size.height}px`;
}

export default async function formButtonSize({ page, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const problems = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    for (const entry of ENTRIES) {
      await page.goto(entry.path);
      await page.getByRole("heading", { level: 1, name: entry.heading, exact: true }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const proceed = page.getByRole("button", { name: "確認へ進む", exact: true });
      const generate = page.locator(entry.generate);
      const proceedSize = await measure(proceed);
      const generateSize = await measure(generate);
      problems.push(
        ...primaryProblems(`幅${width} ${entry.screen} › 確認へ進む`, proceedSize, width),
        ...primaryProblems(`幅${width} ${entry.screen} › 生成ボタン`, generateSize, width),
      );
      await proceed.scrollIntoViewIfNeeded();
      await step(`幅 ${width}px：${entry.screen} › ボタン「確認へ進む」${label(proceedSize)}、生成ボタン ${label(generateSize)}`, { screen: entry.screen, fullPage: false });
    }

    await page.goto("/ai/mail");
    await page.getByRole("heading", { level: 1, name: "メール返信を整える", exact: true }).waitFor();
    await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
    await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    const confirm = page.getByRole("button", { name: "確認して続ける", exact: true });
    await confirm.waitFor();
    const back = page.getByRole("button", { name: "入力に戻る", exact: true });
    const confirmSize = await measure(confirm);
    const backSize = await measure(back);
    problems.push(
      ...primaryProblems(`幅${width} mail › 確認して続ける`, confirmSize, width),
      ...secondaryProblems(`幅${width} mail › 入力に戻る`, backSize, width),
    );
    await confirm.scrollIntoViewIfNeeded();
    await step(`幅 ${width}px：mail › 主ボタン「確認して続ける」${label(confirmSize)}、副ボタン「入力に戻る」${label(backSize)}`, { screen: "mail", fullPage: false });
    await back.click();

    await page.goto("/ai/shared-form");
    await page.getByRole("heading", { name: "フォームの共通画面", exact: true }).waitFor();
    await page.getByLabel("入力").fill("園だよりの文案");
    const sharedProceed = page.getByRole("button", { name: "確認へ進む", exact: true });
    const sharedNew = page.getByRole("button", { name: "新しく作成", exact: true });
    const sharedProceedSize = await measure(sharedProceed);
    const sharedNewSize = await measure(sharedNew);
    problems.push(
      ...primaryProblems(`幅${width} shared-form › 確認へ進む`, sharedProceedSize, width),
      ...secondaryProblems(`幅${width} shared-form › 新しく作成`, sharedNewSize, width),
    );
    await sharedProceed.scrollIntoViewIfNeeded();
    await step(`幅 ${width}px：shared-form › 主ボタン「確認へ進む」${label(sharedProceedSize)}、副ボタン「新しく作成」${label(sharedNewSize)}`, { screen: "shared-form", fullPage: false });
  }

  expect(problems.length === 0, `ボタンの大きさが規則と合わない:\n${problems.join("\n")}`);
}
