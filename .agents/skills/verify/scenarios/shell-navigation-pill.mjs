export const feature = "home-shell";
export const screens = ["home", "runs", "settings", "mail"];

const GARDEN = "検証ひだまりナビ園";
const GAP_PX = 12;
const TOUCH_PX = 44;
const ICON_STROKE_PX = 1.5;
const STROKE_TOLERANCE_PX = 0.05;
const STROKED_SHAPES = "path, circle, ellipse, line, polyline, polygon, rect";
const RING_MIN_PX = 2;
const SUBPIXEL_PX = 0.5;
const MIDLINE_PX = 1;
const EDGE_LINKS = ["ホーム", "設定"];
const LAST_EDGE_LINK = EDGE_LINKS.at(-1);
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
    .filter(({ gap }) => Math.abs(gap) > SUBPIXEL_PX)
    .map(({ name, gap }) => `${name} の手前に ${gap.toFixed(1)}px の隙間`);
}

async function strokeProblems(navigation) {
  const strokes = await navigation.locator("svg").evaluateAll((icons, selector) => icons.flatMap((icon) => {
    const viewBoxWidth = icon.viewBox.baseVal?.width ?? 0;
    const scale = viewBoxWidth > 0 ? icon.getBoundingClientRect().width / viewBoxWidth : Number.NaN;
    return [...icon.querySelectorAll(selector)].map((shape) => {
      const style = getComputedStyle(shape);
      return Number.parseFloat(style.strokeWidth) * (style.vectorEffect === "non-scaling-stroke" ? 1 : scale);
    });
  }), STROKED_SHAPES);
  if (strokes.length === 0) return ["線を持つ図形が見つからない"];
  return strokes
    .filter((stroke) => !(Math.abs(stroke - ICON_STROKE_PX) <= STROKE_TOLERANCE_PX))
    .map((stroke) => `表示上 ${Number.isNaN(stroke) ? "測れない（viewBox がない）" : `${stroke.toFixed(2)}px`}`);
}

async function alignmentProblems(page, { row, start, end }) {
  const measured = await page.evaluate(([rowSelector, startSelector, endSelector]) => {
    const middleY = (box) => box.top + box.height / 2;
    const rowBox = document.querySelector(rowSelector).getBoundingClientRect();
    const startBox = document.querySelector(startSelector).getBoundingClientRect();
    const endBox = document.querySelector(endSelector).getBoundingClientRect();
    return {
      rowMiddleY: middleY(rowBox),
      startMiddleY: middleY(startBox),
      endMiddleY: middleY(endBox),
      startInset: startBox.left,
      endInset: window.innerWidth - endBox.right,
    };
  }, [row, start, end]);
  const problems = [];
  if (Math.abs(measured.startMiddleY - measured.rowMiddleY) > MIDLINE_PX || Math.abs(measured.endMiddleY - measured.rowMiddleY) > MIDLINE_PX) {
    problems.push(`中心線がずれる: ${JSON.stringify(measured)}`);
  }
  if (Math.abs(measured.startInset - measured.endInset) > SUBPIXEL_PX) problems.push(`画面の端からの距離が左右で違う: ${JSON.stringify(measured)}`);
  return problems;
}

async function bandHeightProblems(page, selector) {
  const band = await page.locator(selector).evaluate((element) => {
    const visible = [...element.children].filter((child) => getComputedStyle(child).display !== "none");
    const style = getComputedStyle(element);
    return {
      height: element.getBoundingClientRect().height,
      content: Math.max(...visible.map((child) => child.getBoundingClientRect().height)) + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom),
    };
  });
  return Math.abs(band.height - band.content) > SUBPIXEL_PX ? [`高さが中身と上下の余白から決まっていない: ${JSON.stringify(band)}`] : [];
}

async function ringProblems(page, linkOf) {
  await page.keyboard.press("Tab");
  const problems = [];
  for (const name of EDGE_LINKS) {
    await linkOf(name).focus();
    const ring = await linkOf(name).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const bar = element.closest("nav").getBoundingClientRect();
      const style = getComputedStyle(element);
      const reach = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
      return {
        visible: element.matches(":focus-visible") && style.outlineStyle === "solid",
        width: Number.parseFloat(style.outlineWidth),
        overflow: Math.max(bar.left - (box.left - reach), box.right + reach - bar.right, bar.top - (box.top - reach), box.bottom + reach - bar.bottom),
      };
    });
    if (!ring.visible || ring.width < RING_MIN_PX) problems.push(`「${name}」にキーボードのフォーカスの輪郭（${RING_MIN_PX}px 以上の実線）が出ない: ${JSON.stringify(ring)}`);
    else if (ring.overflow > SUBPIXEL_PX) problems.push(`「${name}」のフォーカスの輪郭がナビの外へ ${ring.overflow.toFixed(1)}px 出る`);
  }
  return problems;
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
  expectNoProblems("タブバーと上部バーで 表示上 1.5px の線でないアイコン", [...await strokeProblems(mobile), ...await strokeProblems(page.locator(".app-topbar"))]);
  expectNoProblems("320px の上部バー", await bandHeightProblems(page, ".app-topbar"));
  expectNoProblems("320px の上部バーのロゴと設定ボタン", await alignmentProblems(page, { row: ".app-topbar", start: ".app-brand--mobile", end: ".topbar-settings" }));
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

  expectNoProblems("320px のタブバーの端の項目のフォーカス", await ringProblems(page, mobileLink));
  await step(`home › キーボードで「${LAST_EDGE_LINK}」にフォーカス → 明るい輪郭がタブバーの内側に出る`, { screen: "home", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await mobileLink("設定").click();
  await page.waitForURL((url) => url.pathname === "/settings");
  const reduced = await pillOf(await currentLink(mobile, "設定"));
  expect(reduced.slide && reduced.animation === "motion-fade", `reduced-motion ではピルを滑らせず透明度だけにするはず: ${JSON.stringify(reduced)}`);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.setViewportSize({ width: 768, height: 800 });
  await page.locator(".app-topbar p").waitFor();
  expectNoProblems("768px の上部バー（画面名あり）", await bandHeightProblems(page, ".app-topbar"));
  expectNoProblems("768px の上部バーのロゴと設定ボタン", await alignmentProblems(page, { row: ".app-topbar", start: ".app-brand--mobile", end: ".topbar-settings" }));

  await page.setViewportSize({ width: 1280, height: 800 });
  const main = page.getByRole("navigation", { name: "メインナビゲーション" });
  const mainLink = (name) => main.getByRole("link", { name, exact: true });
  await mainLink("ホーム").waitFor();
  const layout = await main.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const brand = document.querySelector(".app-masthead .app-brand").getBoundingClientRect();
    const user = document.querySelector(".app-masthead .app-user").getBoundingClientRect();
    const garden = document.querySelector(".app-masthead .garden-status");
    const masthead = document.querySelector(".app-masthead").getBoundingClientRect();
    return {
      centerX: box.left + box.width / 2,
      pageCenterX: window.innerWidth / 2,
      left: box.left,
      right: box.right,
      bottom: box.bottom,
      brandRight: brand.right,
      userLeft: user.left,
      gardenShown: garden !== null,
      mastheadBottom: masthead.bottom,
    };
  });
  expect(Math.abs(layout.centerX - layout.pageCenterX) <= MIDLINE_PX, `PC のナビが上中央にない: ${JSON.stringify(layout)}`);
  expect(layout.brandRight <= layout.left && layout.userLeft >= layout.right, `PC のナビとロゴ・利用者の表示が重なる: ${JSON.stringify(layout)}`);
  expect(!layout.gardenShown, `園を選べているときは上部に園の札を出さない（各画面の「表示中の園」と二重になる）: ${JSON.stringify(layout)}`);
  expect(layout.mastheadBottom - layout.bottom <= SUBPIXEL_PX, `園の札がないときは上部の帯が1段で、ナビの下に空きの段を残さない: ${JSON.stringify(layout)}`);
  const mainBoxes = await linkBoxes(main);
  expectNoProblems("1280px のナビで 44px に届かない項目", touchProblems(mainBoxes));
  expectNoProblems("1280px のロゴ・ナビ・利用者の表示", await alignmentProblems(page, { row: ".app-masthead .app-nav", start: ".app-masthead .app-brand", end: ".app-masthead .app-user" }));
  expectNoProblems("1280px のナビの項目どうしの隙間", gapProblems(mainBoxes));
  expectNoProblems("1280px のナビで 表示上 1.5px の線でないアイコン", await strokeProblems(main));
  expectNoProblems("1280px のナビの端の項目のフォーカス", await ringProblems(page, mainLink));
  await step(`settings › 1280px：キーボードで「${LAST_EDGE_LINK}」にフォーカス → 輪郭が全丸ナビの内側に収まる`, { screen: "settings", fullPage: false });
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

  await page.getByLabel("受信したメール").fill("");
  await page.route("**/api/v1/organizations", (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
  await page.goto("/settings");
  const notice = page.locator(".app-masthead .garden-status");
  await notice.getByText("園情報を表示できません", { exact: true }).waitFor();
  const failedLayout = await notice.evaluate((element) => ({
    noticeTop: element.getBoundingClientRect().top,
    noticeLeft: element.getBoundingClientRect().left,
    brandLeft: document.querySelector(".app-masthead .app-brand").getBoundingClientRect().left,
    navBottom: document.querySelector(".app-masthead .app-nav").getBoundingClientRect().bottom,
  }));
  expect(failedLayout.noticeTop >= failedLayout.navBottom && Math.abs(failedLayout.noticeLeft - failedLayout.brandLeft) <= SUBPIXEL_PX, `園情報を取れないときの札は、ナビの下の段にロゴと左をそろえて出す: ${JSON.stringify(failedLayout)}`);
  await step("settings › 1280px：園情報を取れないときだけ、ナビの下に「園情報を表示できません」の札", { screen: "settings", fullPage: false });
  await page.unroute("**/api/v1/organizations");
}
