export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "nurie", "illust", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "shared-form"];

const WIDTHS = Object.freeze([1280, 320]);

const ENTRIES = Object.freeze([
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える", generate: /^返信文面を生成/u },
  { screen: "seisaku", path: "/ai/seisaku", heading: "製作レシピを整える", generate: /^製作レシピを生成/u },
  { screen: "nurie", path: "/ai/nurie", heading: "ぬりえを整える", generate: /^ぬりえを生成/u },
  { screen: "illust", path: "/ai/illust", heading: "イラストを整える", generate: /^イラストを生成/u },
  { screen: "youroku", path: "/ai/youroku", heading: "指導要録を整える", generate: /^指導要録を生成/u },
  { screen: "kotoba", path: "/ai/kotoba", heading: "言葉をモンテ流に変える", generate: /^言い方を生成/u },
  { screen: "otayori", path: "/ai/otayori", heading: "お便りをつくる", generate: /^お便りを生成/u },
  { screen: "denwa", path: "/ai/denwa", heading: "電話の台本をつくる", generate: /^電話の台本を生成/u },
  { screen: "hiyari", path: "/ai/hiyari", heading: "ヒヤリハットの報告をつくる", generate: /^報告の下書きを生成/u },
  { screen: "asobi", path: "/ai/asobi", heading: "遊びの案をつくる", generate: /^遊びの案を生成/u },
  { screen: "hattatsu", path: "/ai/hattatsu", heading: "関わり方を考える", generate: /^関わり方の案を生成/u },
  { screen: "ehon", path: "/ai/ehon", heading: "絵本を探す", generate: /^絵本を探す/u },
]);

function readRule(page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    document.body.append(probe);
    const pixels = (name) => {
      probe.style.width = `var(${name})`;
      return Math.round(parseFloat(getComputedStyle(probe).width));
    };
    const rule = {
      primaryHeight: pixels("--app-button-primary-min-height"),
      primaryWidth: pixels("--app-button-primary-min-width"),
      secondaryHeight: pixels("--app-button-secondary-min-height"),
    };
    probe.remove();
    return { ...rule, narrow: window.matchMedia("(max-width: 32rem)").matches };
  });
}

function measure(locator) {
  return locator.evaluate((element) => {
    const parent = element.parentElement;
    const style = getComputedStyle(parent);
    const edges = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((sum, key) => sum + parseFloat(style[key]), 0);
    const box = element.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height), parentInner: Math.round(parent.getBoundingClientRect().width - edges) };
  });
}

function primaryProblems(rule, name, size, viewport) {
  const narrow = rule.narrow;
  const problems = [];
  const minimumWidth = Math.min(rule.primaryWidth, size.parentInner);
  if (size.height < rule.primaryHeight) problems.push(`${name}: 主ボタンの高さが${size.height}px（${rule.primaryHeight}px以上のはず）`);
  if (narrow && size.width < size.parentInner - 1) problems.push(`${name}: 幅${viewport}pxで横幅いっぱいでない（${size.width}px / ${size.parentInner}px）`);
  if (!narrow && size.width < minimumWidth) problems.push(`${name}: 主ボタンの幅が${size.width}px（${minimumWidth}px以上のはず）`);
  return problems;
}

function secondaryProblems(rule, name, size, viewport) {
  const problems = [];
  if (size.height < rule.secondaryHeight) problems.push(`${name}: 副ボタンの高さが${size.height}px（${rule.secondaryHeight}px以上のはず）`);
  if (size.width >= size.parentInner - 1) problems.push(`${name}: 幅${viewport}pxで副ボタンが横幅いっぱいになっている（文字幅のはず）`);
  if (size.width >= rule.primaryWidth) problems.push(`${name}: 副ボタンの幅が${size.width}pxで、主ボタンの最小幅${rule.primaryWidth}px以上に広がっている`);
  return problems;
}

function label(size) {
  return `${size.width}×${size.height}px`;
}

export default async function formButtonSize({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const problems = [];
  const one = async (locator, name) => {
    await locator.first().waitFor();
    const count = await locator.count();
    expect(count === 1, `${name} が${count}件（1件のはず）`);
    return measure(locator);
  };
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const rule = await readRule(page);
    for (const entry of ENTRIES) {
      await page.goto(entry.path);
      await page.getByRole("heading", { level: 1, name: entry.heading, exact: true }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const proceed = page.getByRole("button", { name: "確認へ進む", exact: true });
      const proceedSize = await one(proceed, `${entry.screen} › 確認へ進む`);
      const generateSize = await one(page.getByRole("button", { name: entry.generate }), `${entry.screen} › 生成ボタン`);
      problems.push(
        ...primaryProblems(rule, `幅${width} ${entry.screen} › 確認へ進む`, proceedSize, width),
        ...primaryProblems(rule, `幅${width} ${entry.screen} › 生成ボタン`, generateSize, width),
      );
      await proceed.scrollIntoViewIfNeeded();
      await step(`幅 ${width}px：${entry.screen} › ボタン「確認へ進む」${label(proceedSize)}、生成ボタン ${label(generateSize)}`, { screen: entry.screen, fullPage: false });
    }

    await page.goto("/ai/mail");
    await page.getByRole("heading", { level: 1, name: "メール返信を整える", exact: true }).waitFor();
    const manual = page.getByRole("button", { name: "件名と本文を自分で書く", exact: true });
    const manualSize = await one(manual, "mail › 件名と本文を自分で書く");
    problems.push(...secondaryProblems(rule, `幅${width} mail › 件名と本文を自分で書く`, manualSize, width));
    await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
    await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    const confirm = page.getByRole("button", { name: "確認して続ける", exact: true });
    await confirm.waitFor();
    const confirmSize = await one(confirm, "mail › 確認して続ける");
    const backSize = await one(page.getByRole("button", { name: "入力に戻る", exact: true }), "mail › 入力に戻る");
    problems.push(
      ...primaryProblems(rule, `幅${width} mail › 確認して続ける`, confirmSize, width),
      ...secondaryProblems(rule, `幅${width} mail › 入力に戻る`, backSize, width),
    );
    await confirm.scrollIntoViewIfNeeded();
    await step(`幅 ${width}px：mail › 主ボタン「確認して続ける」${label(confirmSize)}、副ボタン「入力に戻る」${label(backSize)}「件名と本文を自分で書く」${label(manualSize)}`, { screen: "mail", fullPage: false });

    await page.goto("/ai/shared-form");
    await page.getByRole("heading", { name: "フォームの共通画面", exact: true }).waitFor();
    await page.getByLabel("入力", { exact: true }).fill("園だよりの文案");
    const sharedProceed = page.getByRole("button", { name: "確認へ進む", exact: true });
    const sharedProceedSize = await one(sharedProceed, "shared-form › 確認へ進む");
    const sharedNewSize = await one(page.getByRole("button", { name: "新しく作成", exact: true }), "shared-form › 新しく作成");
    await sharedProceed.click();
    const sharedConfirm = page.getByRole("button", { name: "確認して続ける", exact: true });
    await sharedConfirm.waitFor();
    const sharedConfirmSize = await one(sharedConfirm, "shared-form › 確認して続ける");
    problems.push(
      ...primaryProblems(rule, `幅${width} shared-form › 確認へ進む`, sharedProceedSize, width),
      ...primaryProblems(rule, `幅${width} shared-form › 確認して続ける`, sharedConfirmSize, width),
      ...secondaryProblems(rule, `幅${width} shared-form › 新しく作成`, sharedNewSize, width),
    );
    await sharedConfirm.scrollIntoViewIfNeeded();
    await step(`幅 ${width}px：shared-form › 主ボタン「確認へ進む」${label(sharedProceedSize)}「確認して続ける」${label(sharedConfirmSize)}、副ボタン「新しく作成」${label(sharedNewSize)}`, { screen: "shared-form", fullPage: false });
  }

  expect(problems.length === 0, `ボタンの大きさが規則と合わない:\n${problems.join("\n")}`);
}
