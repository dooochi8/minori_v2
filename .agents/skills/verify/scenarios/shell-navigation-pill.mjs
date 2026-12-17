export const feature = "home-shell";
export const screens = ["home", "runs", "settings", "mail"];

const GARDEN = "検証ひだまりナビ園";
const GAP_PX = 12;
const TOUCH_PX = 44;
const ICON_STROKE_PX = 1.5;
const SCRIM = "rgba(59, 42, 32, 0.4)";
const DARK_SCRIM = "rgba(0, 0, 0, 0.55)";

async function currentLink(navigation, name) {
  const link = navigation.locator('a[aria-current="page"]').filter({ hasText: name });
  await link.waitFor();
  return link;
}

function settle(page) {
  return page.evaluate(() => Promise.all(document.getAnimations()
    .filter((animation) => animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
    .map((animation) => animation.finished)));
}

async function pillOf(link) {
  return link.evaluate((element) => {
    const pill = getComputedStyle(element, "::before");
    return {
      current: element.getAttribute("aria-current"),
      slide: element.hasAttribute("data-nav-slide"),
      from: element.style.getPropertyValue("--nav-pill-from"),
      background: pill.backgroundColor,
      animation: pill.animationName,
      duration: pill.animationDuration,
    };
  });
}

async function linkBoxes(navigation) {
  return navigation.getByRole("link").evaluateAll((links) => links.map((link) => {
    const box = link.getBoundingClientRect();
    return { name: link.textContent, width: box.width, height: box.height, left: box.left, right: box.right };
  }));
}

function touchProblems(boxes) {
  return boxes
    .filter(({ width, height }) => width < TOUCH_PX || height < TOUCH_PX)
    .map(({ name, width, height }) => `${name} ${Math.round(width)}×${Math.round(height)}px`);
}

function gapProblems(boxes) {
  return boxes.slice(1)
    .map((box, index) => ({ name: box.name, gap: box.left - boxes[index].right }))
    .filter(({ gap }) => Math.abs(gap) > 0.5)
    .map(({ name, gap }) => `${name} の手前に ${gap.toFixed(1)}px の隙間`);
}

async function strokeProblems(navigation) {
  const strokes = await navigation.locator("svg").evaluateAll((icons) => icons.flatMap((icon) => {
    const scale = icon.getBoundingClientRect().width / icon.viewBox.baseVal.width;
    return [...icon.querySelectorAll("path")].map((path) => {
      const style = getComputedStyle(path);
      return Number.parseFloat(style.strokeWidth) * (style.vectorEffect === "non-scaling-stroke" ? 1 : scale);
    });
  }));
  return strokes.filter((stroke) => Math.abs(stroke - ICON_STROKE_PX) > 0.05).map((stroke) => `${stroke.toFixed(2)}px`);
}

async function focusRing(link) {
  return link.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const bar = element.parentElement.getBoundingClientRect();
    const style = getComputedStyle(element);
    const ring = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
    return {
      visible: element.matches(":focus-visible") && style.outlineStyle !== "none",
      overflow: Math.max(bar.left - (box.left - ring), box.right + ring - bar.right, bar.top - (box.top - ring), box.bottom + ring - bar.bottom),
    };
  });
}

async function expectRingInside({ expect, link, name, where }) {
  await link.focus();
  const ring = await focusRing(link);
  expect(ring.visible, `${where}端の「${name}」にキーボードのフォーカスの輪郭が出ない`);
  expect(ring.overflow <= 0.5, `${where}端の「${name}」のフォーカスの輪郭が外へ ${ring.overflow.toFixed(1)}px 出る`);
}

export default async function shellNavigationPill({ page, step, login, signedInHome, seed, expect, expectNoProblems }) {
  const user = await seed({ verified: true, garden: GARDEN, role: "owner" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const mobile = page.getByRole("navigation", { name: "モバイルナビゲーション" });
  const mobileLink = (name) => mobile.getByRole("link", { name, exact: true });
  await mobileLink("園の管理").waitFor();
  const bar = await mobile.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { left: box.left, right: window.innerWidth - box.right, bottom: window.innerHeight - box.bottom, radius: getComputedStyle(element).borderTopLeftRadius };
  });
  expect(bar.left >= GAP_PX && bar.right >= GAP_PX && bar.bottom >= GAP_PX, `320px のタブバーが画面の端から浮いていない: ${JSON.stringify(bar)}`);
  expect(Number.parseFloat(bar.radius) >= 999, `タブバーが全丸でない: ${bar.radius}`);
  const mobileBoxes = await linkBoxes(mobile);
  expectNoProblems("320px のタブバーで 44px に届かない項目", touchProblems(mobileBoxes));
  expectNoProblems("320px のタブバーの項目どうしの隙間", gapProblems(mobileBoxes));
  expectNoProblems("320px のタブバーで表示上 1.5px でないアイコンの線", await strokeProblems(mobile));
  const topbar = await page.locator(".app-topbar").evaluate((element) => {
    const box = element.getBoundingClientRect();
    const brand = element.querySelector(".app-brand--mobile").getBoundingClientRect();
    const settings = element.querySelector(".topbar-settings").getBoundingClientRect();
    const tallest = Math.max(...[...element.children].map((child) => child.getBoundingClientRect().height));
    const style = getComputedStyle(element);
    return {
      height: box.height,
      band: tallest + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom),
      brandMiddle: brand.top + brand.height / 2,
      settingsMiddle: settings.top + settings.height / 2,
      brandInset: brand.left,
      settingsInset: window.innerWidth - settings.right,
    };
  });
  expect(Math.abs(topbar.height - topbar.band) <= 0.5, `上部バーの高さが中身（設定ボタンなど）と上下の余白から決まっていない: ${JSON.stringify(topbar)}`);
  expect(Math.abs(topbar.brandMiddle - topbar.settingsMiddle) <= 1, `上部バーのロゴと設定ボタンの中心線がずれる: ${JSON.stringify(topbar)}`);
  expect(Math.abs(topbar.brandInset - topbar.settingsInset) <= 0.5, `上部バーのロゴと設定ボタンの端からの距離が左右で違う: ${JSON.stringify(topbar)}`);
  const home = await pillOf(mobileLink("ホーム"));
  const runsBefore = await pillOf(mobileLink("AI結果"));
  expect(home.current === "page" && home.background !== "rgba(0, 0, 0, 0)", `ホームの項目にピルがない: ${JSON.stringify(home)}`);
  expect(runsBefore.background === "rgba(0, 0, 0, 0)", `現在地でない項目にピルが出ている: ${JSON.stringify(runsBefore)}`);
  expect(!home.slide, "ログイン直後の表示でピルが滑っている");
  await step("home › 320px：タブバーが下に浮いた全丸で、ホームにピル。各項目は 44px 以上", { screen: "home", fullPage: false });

  await mobileLink("AI結果").click();
  await page.waitForURL((url) => url.pathname === "/runs");
  const runs = await pillOf(await currentLink(mobile, "AI結果"));
  expect(runs.current === "page" && runs.slide && runs.from === "-2", `ホームから AI結果 へ2つ右に滑るはず: ${JSON.stringify(runs)}`);
  expect(runs.animation === "motion-slide" && runs.duration === "0.2s", `ピルは --motion-base の motion-slide で滑るはず: ${JSON.stringify(runs)}`);
  await settle(page);
  await step("runs › タブバー「AI結果」→ ホームから 200ms で滑ったピルが止まる", { screen: "runs", fullPage: false });

  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/");
  const back = await pillOf(await currentLink(mobile, "ホーム"));
  expect(back.current === "page" && !back.slide, `戻るでは滑らせないはず: ${JSON.stringify(back)}`);

  await page.keyboard.press("Tab");
  await mobileLink("設定").focus();
  const focus = await mobileLink("設定").evaluate((element) => {
    const style = getComputedStyle(element);
    return { visible: element.matches(":focus-visible"), style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
  });
  expect(focus.visible && focus.style === "solid" && Number.parseFloat(focus.width) >= 2, `タブバーのフォーカスが見えない: ${JSON.stringify(focus)}`);
  for (const name of ["ホーム", "設定"]) await expectRingInside({ expect, link: mobileLink(name), name, where: "タブバー" });
  await step("home › キーボードで「設定」にフォーカス → 明るい輪郭が出る", { screen: "home", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await mobileLink("設定").click();
  await page.waitForURL((url) => url.pathname === "/settings");
  const reduced = await pillOf(await currentLink(mobile, "設定"));
  expect(reduced.slide && reduced.animation === "motion-fade", `reduced-motion ではピルを滑らせず透明度だけにするはず: ${JSON.stringify(reduced)}`);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.setViewportSize({ width: 1280, height: 800 });
  const main = page.getByRole("navigation", { name: "メインナビゲーション" });
  const mainLink = (name) => main.getByRole("link", { name, exact: true });
  await mainLink("ホーム").waitFor();
  const layout = await main.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const brand = document.querySelector(".app-masthead .app-brand").getBoundingClientRect();
    const user = document.querySelector(".app-masthead .app-user").getBoundingClientRect();
    const garden = document.querySelector(".app-masthead .garden-status").getBoundingClientRect();
    return {
      centerX: box.left + box.width / 2,
      pageCenterX: window.innerWidth / 2,
      left: box.left,
      right: box.right,
      bottom: box.bottom,
      brandRight: brand.right,
      userLeft: user.left,
      gardenTop: garden.top,
      middleY: box.top + box.height / 2,
      brandMiddleY: brand.top + brand.height / 2,
      userMiddleY: user.top + user.height / 2,
      brandInset: brand.left,
      userInset: window.innerWidth - user.right,
    };
  });
  expect(Math.abs(layout.centerX - layout.pageCenterX) <= 1, `PC のナビが上中央にない: ${JSON.stringify(layout)}`);
  expect(layout.brandRight <= layout.left && layout.userLeft >= layout.right, `PC のナビとロゴ・利用者の表示が重なる: ${JSON.stringify(layout)}`);
  expect(layout.gardenTop >= layout.bottom, `PC の園の表示はナビの下の段に出るはず: ${JSON.stringify(layout)}`);
  const mainBoxes = await linkBoxes(main);
  expectNoProblems("1280px のナビで 44px に届かない項目", touchProblems(mainBoxes));
  expect(Math.abs(layout.brandMiddleY - layout.middleY) <= 1 && Math.abs(layout.userMiddleY - layout.middleY) <= 1, `PC のロゴ・ナビ・利用者の表示の中心線がずれる: ${JSON.stringify(layout)}`);
  expect(Math.abs(layout.brandInset - layout.userInset) <= 0.5, `PC のロゴと利用者の表示の端からの距離が左右で違う: ${JSON.stringify(layout)}`);
  expectNoProblems("1280px のナビの項目どうしの隙間", gapProblems(mainBoxes));
  expectNoProblems("1280px のナビで表示上 1.5px でないアイコンの線", await strokeProblems(main));
  await page.keyboard.press("Tab");
  for (const name of ["ホーム", "設定"]) await expectRingInside({ expect, link: mainLink(name), name, where: "PC のナビ" });
  await step("settings › 1280px：キーボードで「設定」にフォーカス → 輪郭が全丸ナビの内側に収まる", { screen: "settings", fullPage: false });
  await mainLink("ホーム").click();
  await page.waitForURL((url) => url.pathname === "/");
  const wide = await pillOf(await currentLink(main, "ホーム"));
  expect(wide.slide && wide.from === "4" && wide.animation === "motion-slide", `PC でも設定からホームへ4つ左に滑るはず: ${JSON.stringify(wide)}`);
  await settle(page);
  await step("home › 1280px：上中央の全丸ナビ「ホーム」→ 設定から滑ったピルが止まる", { screen: "home", fullPage: false });

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("明日の遠足の持ち物を教えてください。");
  await mainLink("AI結果").click();
  const dialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await dialog.waitFor();
  await settle(page);
  const dialogLook = () => dialog.evaluate((element) => ({
    radius: getComputedStyle(element).borderTopLeftRadius,
    backdrop: getComputedStyle(element, "::backdrop").backgroundColor,
  }));
  const look = await dialogLook();
  expect(look.radius === "28px" && look.backdrop === SCRIM, `確認ダイアログの角丸と背景がトークンと違う: ${JSON.stringify(look)}`);
  await step("mail › 入力中にナビ「AI結果」→ 角丸 28px の確認ダイアログと、薄く暗い背景", { screen: "mail", fullPage: false });
  const theme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  const dark = await dialogLook();
  await page.evaluate((value) => {
    if (value === null) document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", value);
  }, theme);
  expect(dark.backdrop === DARK_SCRIM, `ダークの確認ダイアログの背景がトークンと違う: ${JSON.stringify(dark)}`);
  await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  expect(new URL(page.url()).pathname === "/ai/mail", "「編集を続ける」で入力画面に残るはず");
}
