import { watchEachFrame } from "./support/frame-watch.mjs";
import { settleMotion } from "./support/motion.mjs";
import { assertStillOnLoad } from "./support/still-on-load.mjs";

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
const BALANCE_PX = 2;
const DEFAULT_TEXT_PX = 16;
const WRAPPING_TEXT_PX = 24;
const EDGE_LINKS = ["ホーム", "設定"];
const LAST_EDGE_LINK = EDGE_LINKS.at(-1);
const PILL_LIMIT_MS = 5000;
const PILL_REST_FRAMES = 3;
const PILL_FIRST_FRAME_SHARE = 0.5;
const PILL_DURATION_MS = 200;
const PILL_EASING = "cubic-bezier(0.23, 1, 0.32, 1)";
const PILL_REST_SHIFT = 0.01;
const PILL_REST_OPACITY = 0.99;
const MOBILE_NAV = "モバイルナビゲーション";
const MAIN_NAV = "メインナビゲーション";
const SCRIM = "rgba(59, 42, 32, 0.4)";
const DARK_SCRIM = "rgba(0, 0, 0, 0.55)";

async function currentLink(navigation, name) {
  const link = navigation.locator('a[aria-current="page"]').filter({ hasText: name });
  await link.waitFor();
  return link;
}

async function pillOf(link) {
  return link.evaluate((element) => {
    const pill = element.querySelector(".nav-pill");
    return {
      current: element.getAttribute("aria-current"),
      from: pill?.getAttribute("data-nav-pill-from") ?? null,
      background: pill ? getComputedStyle(pill).backgroundColor : null,
    };
  });
}

function createPillProbe({ label, href, restShift, restOpacity }) {
  const record = { frames: [], animations: [] };
  let appearedAt = null;
  return {
    record,
    read: (now) => {
      const pill = document.querySelector(`nav[aria-label="${label}"] a[href="${href}"][aria-current="page"] .nav-pill`);
      if (pill === null) return { present: false, moved: false };
      appearedAt ??= now;
      if (record.animations.length === 0) {
        record.animations = pill.getAnimations().map((animation) => {
          const timing = animation.effect.getComputedTiming();
          return { properties: animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key))), duration: timing.duration, endTime: timing.endTime, easing: timing.easing };
        });
      }
      const box = pill.getBoundingClientRect();
      const link = pill.parentElement.getBoundingClientRect();
      const frame = { t: now - appearedAt, shift: (box.left - link.left) / link.width, opacity: Number(getComputedStyle(pill).opacity) };
      record.frames.push(frame);
      return { present: true, moved: Math.abs(frame.shift) > restShift || frame.opacity < restOpacity };
    },
  };
}

async function trackPill(page, { navigation, to, move }) {
  const input = { label: navigation, href: to, restShift: PILL_REST_SHIFT, restOpacity: PILL_REST_OPACITY };
  const { record } = await watchEachFrame(page, { createProbe: createPillProbe, input, watchMs: 0, restFrames: PILL_REST_FRAMES, limitMs: PILL_LIMIT_MS }, move);
  return record;
}

function isAtRest({ shift, opacity }) {
  return Math.abs(shift) <= PILL_REST_SHIFT && opacity >= PILL_REST_OPACITY;
}

function pillMotionProblems({ frames, animations }, { expected, from = 0 }) {
  if (frames.length === 0) return [`移動の後 ${PILL_LIMIT_MS}ms 以内に、行き先のリンクにピルが出ない`];
  const [first] = frames;
  const rest = frames.find(isAtRest);
  const problems = [];
  if (!rest) problems.push(`移動の後 ${PILL_LIMIT_MS}ms 以内にピルが止まらない: 最後 ${JSON.stringify(frames.at(-1))}`);
  if (expected === "slide") {
    if (Math.sign(first.shift) !== Math.sign(from) || Math.abs(first.shift) < Math.abs(from) * PILL_FIRST_FRAME_SHARE || Math.abs(first.shift) > Math.abs(from) + PILL_REST_SHIFT) {
      problems.push(`ピルが元の項目の側（${from} 個分）から出ない: 最初の位置 ${first.shift.toFixed(2)}`);
    }
    const backwards = frames.slice(1).find((frame, index) => Math.abs(frame.shift) > Math.abs(frames[index].shift) + PILL_REST_SHIFT);
    if (backwards) problems.push(`ピルが行き先から遠ざかるフレームがある: ${JSON.stringify(backwards)}`);
    const transform = animations.find(({ properties }) => properties.includes("transform"));
    if (!transform) problems.push(`ピルの位置が合成できる transform の動き（WAAPI）で動いていない: ${JSON.stringify(animations)}`);
    else if (transform.duration !== PILL_DURATION_MS || transform.endTime !== PILL_DURATION_MS || transform.easing !== PILL_EASING) problems.push(`ピルの動きが、遅れなしの ${PILL_DURATION_MS}ms ${PILL_EASING} でない: ${JSON.stringify(transform)}`);
  } else {
    const moved = frames.find(({ shift }) => Math.abs(shift) > PILL_REST_SHIFT);
    if (moved) problems.push(`ピルが位置を動かした: ${JSON.stringify(moved)}`);
    if (animations.some(({ properties }) => properties.includes("transform"))) problems.push(`ピルに位置の動きが付いた: ${JSON.stringify(animations)}`);
    if (expected === "fade") {
      if (first.opacity >= PILL_REST_OPACITY) problems.push(`reduced-motion でピルが透明度の変化なしに出た: ${JSON.stringify(first)}`);
      const fades = animations.filter(({ properties }) => properties.includes("opacity"));
      if (fades.length === 0 || fades.some(({ endTime }) => endTime !== PILL_DURATION_MS)) problems.push(`reduced-motion のピルの透明度が、遅れなしの ${PILL_DURATION_MS}ms で変わらない: ${JSON.stringify(animations)}`);
    }
    if (expected === "still" && frames.some(({ opacity }) => opacity < PILL_REST_OPACITY)) problems.push("滑らせない移動でピルが薄くなった");
  }
  return problems;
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

async function tabContents(navigation) {
  return navigation.getByRole("link").evaluateAll((links) => links.map((link) => {
    const label = link.querySelector(".bottom-navigation__label");
    const bar = link.closest("nav").getBoundingClientRect();
    const icon = link.querySelector("svg").getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(label);
    const lines = [...text.getClientRects()];
    const lineHeight = Number.parseFloat(getComputedStyle(label).lineHeight);
    const middles = lines.map(({ top, height }) => top + height / 2);
    const textBottom = Math.max(...middles) + lineHeight / 2;
    return {
      name: link.textContent,
      lines: Math.round((Math.max(...middles) - Math.min(...middles)) / lineHeight) + 1,
      above: icon.top - bar.top,
      below: bar.bottom - textBottom,
    };
  }));
}

function balanceProblems(tabs) {
  return tabs
    .filter(({ above, below }) => Math.abs(above - below) > BALANCE_PX)
    .map(({ name, above, below }) => `${name} の上の空き ${above.toFixed(1)}px と下の空き ${below.toFixed(1)}px がそろわない`);
}

function wrappedTabProblems(tabs) {
  const counts = new Set(tabs.map(({ lines }) => lines));
  if (!counts.has(1) || !counts.has(2)) return [`1行と2行の名前が混ざらず、アイコンの高さを確かめられない: ${JSON.stringify(tabs)}`];
  const [first] = tabs;
  return tabs.flatMap(({ name, above, below }) => [
    ...(Math.abs(above - first.above) > SUBPIXEL_PX ? [`${name} のアイコンの高さが ${first.name} と ${(above - first.above).toFixed(1)}px 違う`] : []),
    ...(below < 0 ? [`${name} の文字がタブバーの下へ ${(-below).toFixed(1)}px 出る`] : []),
  ]);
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

export default async function shellNavigationPill({ page, context, step, login, signedInHome, seed, expect, expectNoProblems }) {
  const user = await seed({ verified: true, garden: GARDEN, role: "owner" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const mobile = page.getByRole("navigation", { name: MOBILE_NAV });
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
  expectNoProblems("320px のタブバーのアイコンと文字の上下の空き", balanceProblems(await tabContents(mobile)));
  expectNoProblems("タブバーと上部バーで 表示上 1.5px の線でないアイコン", [...await strokeProblems(mobile), ...await strokeProblems(page.locator(".app-topbar"))]);
  expectNoProblems("320px の上部バー", await bandHeightProblems(page, ".app-topbar"));
  expectNoProblems("320px の上部バーのロゴと設定ボタン", await alignmentProblems(page, { row: ".app-topbar", start: ".app-brand--mobile", end: ".topbar-settings" }));
  const home = await pillOf(mobileLink("ホーム"));
  const runsBefore = await pillOf(mobileLink("AI結果"));
  expect(home.current === "page" && home.background !== null && home.background !== "rgba(0, 0, 0, 0)", `ホームの項目にピルがない: ${JSON.stringify(home)}`);
  expect(runsBefore.background === null, `現在地でない項目にピルが出ている: ${JSON.stringify(runsBefore)}`);
  expect(home.from === null, "ログイン直後の表示でピルが滑っている");
  await step("home › 320px：タブバーが下に浮いた全丸で、ホームにピル。各項目は 44px 以上で、中身は上下の真ん中", { screen: "home", fullPage: false });

  const browserSettings = await context.newCDPSession(page);
  const setTextSize = async (standard) => {
    await browserSettings.send("Page.setFontSizes", { fontSizes: { standard } });
    await page.waitForFunction((size) => getComputedStyle(document.documentElement).fontSize === `${size}px`, standard);
  };
  await page.setViewportSize({ width: 390, height: 844 });
  expectNoProblems("390px のタブバーのアイコンと文字の上下の空き", balanceProblems(await tabContents(mobile)));
  await setTextSize(WRAPPING_TEXT_PX);
  expectNoProblems("390px・文字150% のタブバー", wrappedTabProblems(await tabContents(mobile)));
  await step("home › 390px・文字150%：名前が2行に折り返す項目があっても、アイコンの高さがそろう", { screen: "home", fullPage: false });
  await setTextSize(DEFAULT_TEXT_PX);
  await page.setViewportSize({ width: 320, height: 640 });

  const slide = await trackPill(page, { navigation: MOBILE_NAV, to: await mobileLink("AI結果").getAttribute("href"), move: async () => {
    await mobileLink("AI結果").click();
    await page.waitForURL((url) => url.pathname === "/runs");
  } });
  const runs = await pillOf(await currentLink(mobile, "AI結果"));
  expect(runs.current === "page" && runs.from === "-2", `ホームから AI結果 へ2つ右に滑るはず: ${JSON.stringify(runs)}`);
  expectNoProblems("タブバー「AI結果」でピルがホームから滑る動き", pillMotionProblems(slide, { expected: "slide", from: -2 }));
  await step("runs › タブバー「AI結果」→ ホームから 200ms で滑ったピルが止まる", { screen: "runs", fullPage: false });

  const reloaded = await assertStillOnLoad(page, "nav-pill", {
    load: () => page.reload(),
    loaded: () => mobile.and(page.locator('[aria-busy="false"]')).waitFor(),
  });
  expect((await pillOf(await currentLink(mobile, "AI結果"))).from === null, "再読み込みの後はピルが滑らないはず");
  await step(`runs › 再読み込み → 園の読み込み完了まで、ピルは1フレームも動かない（${reloaded.frames} フレーム）`, { screen: "runs", fullPage: false });

  const back = await trackPill(page, { navigation: MOBILE_NAV, to: "/", move: async () => {
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/");
  } });
  expect((await pillOf(await currentLink(mobile, "ホーム"))).from === null, "戻るではピルを滑らせないはず");
  expectNoProblems("戻るでのピル", pillMotionProblems(back, { expected: "still" }));

  expectNoProblems("320px のタブバーの端の項目のフォーカス", await ringProblems(page, mobileLink));
  await step(`home › キーボードで「${LAST_EDGE_LINK}」にフォーカス → 明るい輪郭がタブバーの内側に出る`, { screen: "home", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedFrames = await trackPill(page, { navigation: MOBILE_NAV, to: "/settings", move: async () => {
    await mobileLink("設定").click();
    await page.waitForURL((url) => url.pathname === "/settings");
  } });
  const reduced = await pillOf(await currentLink(mobile, "設定"));
  expect(reduced.from === "-4", `reduced-motion でもナビで移ったことは同じに扱うはず: ${JSON.stringify(reduced)}`);
  expectNoProblems("reduced-motion のピル（位置は動かさず透明度だけ）", pillMotionProblems(reducedFrames, { expected: "fade" }));
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.setViewportSize({ width: 768, height: 800 });
  await page.locator(".app-topbar p").waitFor();
  expectNoProblems("768px の上部バー（画面名あり）", await bandHeightProblems(page, ".app-topbar"));
  expectNoProblems("768px の上部バーのロゴと設定ボタン", await alignmentProblems(page, { row: ".app-topbar", start: ".app-brand--mobile", end: ".topbar-settings" }));

  await page.setViewportSize({ width: 1280, height: 800 });
  const main = page.getByRole("navigation", { name: MAIN_NAV });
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
  const wideFrames = await trackPill(page, { navigation: MAIN_NAV, to: "/", move: async () => {
    await mainLink("ホーム").click();
    await page.waitForURL((url) => url.pathname === "/");
  } });
  const wide = await pillOf(await currentLink(main, "ホーム"));
  expect(wide.from === "4", `PC でも設定からホームへ4つ左に滑るはず: ${JSON.stringify(wide)}`);
  expectNoProblems("PC のナビ「ホーム」でピルが設定から滑る動き", pillMotionProblems(wideFrames, { expected: "slide", from: 4 }));
  await step("home › 1280px：上中央の全丸ナビ「ホーム」→ 設定から滑ったピルが止まる", { screen: "home", fullPage: false });

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("明日の遠足の持ち物を教えてください。");
  await mainLink("AI結果").click();
  const dialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await dialog.waitFor();
  await settleMotion(page);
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
