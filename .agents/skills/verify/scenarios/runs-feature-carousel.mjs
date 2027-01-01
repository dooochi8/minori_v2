import { nextFrames } from "./support/frame-watch.mjs";
import { settleMotion } from "./support/motion.mjs";
import { assertStillOnLoad } from "./support/still-on-load.mjs";

export const feature = "ai-results";
export const screens = ["mail", "runs"];

const NO_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
const DEVICES = Object.freeze([
  { name: "幅320", width: 320, height: 640, insets: NO_INSETS, fitsAll: false },
  { name: "iPhone 17 Pro 縦", width: 402, height: 874, insets: { top: 62, right: 0, bottom: 34, left: 0 }, fitsAll: false },
  { name: "iPhone 17 Pro 横", width: 874, height: 402, insets: { top: 0, right: 62, bottom: 20, left: 62 }, fitsAll: false },
  { name: "幅801", width: 801, height: 800, insets: NO_INSETS, fitsAll: true },
  { name: "幅820", width: 820, height: 800, insets: NO_INSETS, fitsAll: true },
  { name: "幅901", width: 901, height: 800, insets: NO_INSETS, fitsAll: true },
  { name: "幅1000", width: 1000, height: 800, insets: NO_INSETS, fitsAll: true },
  { name: "幅1280", width: 1280, height: 800, insets: NO_INSETS, fitsAll: true },
]);

const FULL_APP_COUNT = 15;
const LONGEST_APP_NAMES = Object.freeze(["発達特性サポート", "ヒヤリハット報告", "モンテ流言葉変換"]);

const PINNED_SCREEN_SHARE = 0.25;
const PAST_PX = 400;
const SUBPIXEL = 0.5;
const COLLAPSE_SLACK = 0.05;
const RING_SLACK_PX = 6;
const UNDER_BAND_PX = 8;
const FOCUS_CHECK_HEIGHT = 520;

function historyRequest(page) {
  return page.waitForResponse((response) =>
    /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname) && response.request().method() === "GET");
}

function selectionSettled(page) {
  return page.waitForFunction((slack) => {
    const ring = document.querySelector(".feature-carousel__selected");
    const item = document.querySelector(".feature-carousel__input:checked")?.closest(".feature-carousel__item");
    if (!ring || !item) return false;
    const ringRect = ring.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    return ringRect.left >= itemRect.left - slack && ringRect.right <= itemRect.right + slack && ringRect.top >= itemRect.top - slack && ringRect.bottom <= itemRect.bottom + slack;
  }, RING_SLACK_PX, { timeout: 3000 });
}

function measure(page) {
  return page.evaluate(() => {
    const carousel = document.querySelector(".feature-carousel");
    const origin = document.querySelector(".feature-carousel__origin");
    const band = carousel.querySelector(".feature-carousel__band");
    const item = carousel.querySelector(".feature-carousel__item");
    const style = getComputedStyle(carousel);
    const bandRect = band.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const probe = document.elementFromPoint(itemRect.left + itemRect.width / 2, itemRect.top + itemRect.height / 2);
    return {
      collapse: Number.parseFloat(style.getPropertyValue("--collapse")),
      distance: Number.parseFloat(style.getPropertyValue("--feature-carousel-collapse-distance")),
      touchTarget: Number.parseFloat(getComputedStyle(item).minHeight),
      stickyTop: Number.parseFloat(style.top),
      originTop: origin.getBoundingClientRect().top + window.scrollY,
      carouselHeight: carousel.getBoundingClientRect().height,
      band: { top: bandRect.top, bottom: bandRect.bottom, height: bandRect.height },
      bandBackground: getComputedStyle(band).backgroundColor,
      item: { width: itemRect.width, height: itemRect.height },
      itemOnTop: probe !== null && item.contains(probe),
    };
  });
}

function carouselProblems(page, { fitsAll }) {
  return page.evaluate(({ everyCardFits, slack, pinnedShare }) => {
    const track = document.querySelector(".feature-carousel__track");
    const cards = [...track.querySelectorAll(".feature-carousel__item")];
    const band = document.querySelector(".feature-carousel__band").getBoundingClientRect();
    const touchTarget = Number.parseFloat(getComputedStyle(cards[0]).minHeight);
    const rects = cards.map((card) => card.getBoundingClientRect());
    const overflow = (element) => element.scrollWidth - element.clientWidth;
    const isShown = (name) => name.clientHeight > 1;
    const isCut = (name) => name.scrollHeight > name.clientHeight + 1 || overflow(name) > 1;
    const overlaps = (one, other) => one.right > other.left + slack && other.right > one.left + slack && one.bottom > other.top + slack && other.bottom > one.top + slack;

    const problems = [];
    if (overflow(document.documentElement) > slack) problems.push(`ページが横に ${overflow(document.documentElement)}px はみ出す`);
    if (everyCardFits && overflow(track) > slack) problems.push(`列が横に ${overflow(track)}px はみ出す`);
    const cut = [...track.querySelectorAll(".feature-carousel__name")].filter((name) => isShown(name) && isCut(name)).map((name) => name.textContent);
    if (cut.length > 0) problems.push(`名前が切れる: ${cut.join("、")}`);
    const small = rects.filter((rect) => rect.width < touchTarget - slack || rect.height < touchTarget - slack);
    if (small.length > 0) problems.push(`押せる大きさが ${touchTarget}px 未満のカードが ${small.length} 個`);
    if (rects.some((rect, index) => rects.slice(index + 1).some((other) => overlaps(rect, other)))) problems.push("カードどうしが重なる");
    const below = rects.filter((rect) => rect.bottom > band.bottom + slack);
    if (below.length > 0) problems.push(`列の下端からはみ出すカードが ${below.length} 個`);
    const collapsed = Number.parseFloat(getComputedStyle(document.querySelector(".feature-carousel")).getPropertyValue("--collapse")) === 1;
    if (collapsed && band.height > window.innerHeight * pinnedShare) problems.push(`固定した列が画面の高さの ${Math.round(band.height / window.innerHeight * 100)}% を覆う: ${band.height}px`);
    track.scrollLeft = track.scrollWidth;
    const last = cards.at(-1).getBoundingClientRect();
    const view = track.getBoundingClientRect();
    if (last.left < view.left - slack || last.right > view.right + slack) problems.push("最後まで送っても、最後の App が見えない");
    track.scrollLeft = 0;
    return problems;
  }, { everyCardFits: fitsAll, slack: SUBPIXEL, pinnedShare: PINNED_SCREEN_SHARE });
}

async function scrollPast(page, scrolled, expected) {
  const { originTop, stickyTop } = await measure(page);
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, originTop - stickyTop + scrolled));
  await page.waitForFunction(({ value, slack }) => {
    const current = Number.parseFloat(getComputedStyle(document.querySelector(".feature-carousel")).getPropertyValue("--collapse"));
    return Math.abs(current - value) < slack;
  }, { value: expected, slack: COLLAPSE_SLACK });
}

async function generateReply(page) {
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("遠足の持ち物を教えてください。");
  await page.getByLabel("返信で伝える要点").fill("水筒と帽子を持ってくる。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
}

async function openRuns(page) {
  await page.goto("/runs");
  await page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settleMotion(page);
}

async function checkDevice(page, cdp, device, { step, expect, expectNoProblems }) {
  await page.setViewportSize({ width: device.width, height: device.height });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: device.insets });
  await openRuns(page);

  const resting = await measure(page);
  expect(resting.collapse === 0, `上端では広がった形のはず: ${JSON.stringify(resting)}`);
  expect(resting.item.height > resting.touchTarget * 2, `上端ではカードの形のはず: ${JSON.stringify(resting.item)}`);
  expectNoProblems(`広がった列: ${device.name}`, await carouselProblems(page, device));
  await step(`runs を${device.name}で開く → AI App のカードが横に並ぶ`, { screen: "runs", fullPage: false });

  const halfway = resting.distance / 2;
  await scrollPast(page, halfway, 0.5);
  const middle = await measure(page);
  await step(`${device.name}で固定位置から ${halfway}px スクロール → カードが縮む途中（--collapse ${middle.collapse.toFixed(2)}）`, { screen: "runs", fullPage: false });

  await scrollPast(page, PAST_PX, 1);
  const pinned = await measure(page);
  const problems = await carouselProblems(page, device);
  if (Math.abs(pinned.band.top - device.insets.top) > SUBPIXEL) problems.push(`列の上端がセーフエリアの下端と合わない: ${pinned.band.top}px`);
  if (!pinned.itemOnTop) problems.push("固定した丸の上に別の要素が重なっている");
  if (/rgba\(.*, 0\)|transparent/u.test(pinned.bandBackground)) problems.push(`列の背景が透けている: ${pinned.bandBackground}`);
  expectNoProblems(`固定した列: ${device.name}`, problems);
  await step(`${device.name}で ${PAST_PX}px スクロール → 色つきの丸の列が上端（${device.insets.top}px）に固定、丸 ${Math.round(pinned.item.width)}px`, { screen: "runs", fullPage: false });

  const before = await page.evaluate(() => window.scrollY);
  await page.getByRole("radio", { name: "ぬりえ", exact: true }).focus();
  const after = await page.evaluate(() => window.scrollY);
  expect(after === before, `固定した丸へフォーカスしてもページは動かないはず: ${before} → ${after}`);

  const mail = historyRequest(page);
  await page.getByRole("radio", { name: "メール返信", exact: true }).check();
  const mailUrl = new URL((await mail).url());
  expect(mailUrl.searchParams.get("feature") === "mail", `固定した丸から AI App の条件を送るはず: ${mailUrl.search}`);
  await selectionSettled(page);
  const pin = page.getByRole("button", { name: "最新の履歴を取得", exact: true });
  await pin.waitFor();
  await page.setViewportSize({ width: device.width, height: Math.min(device.height, FOCUS_CHECK_HEIGHT) });
  await pin.evaluate((element, offset) => {
    const band = document.querySelector(".feature-carousel__band").getBoundingClientRect();
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - band.top - offset);
  }, UNDER_BAND_PX);
  await nextFrames(page);
  const hidden = await pin.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, bandBottom: document.querySelector(".feature-carousel__band").getBoundingClientRect().bottom, collapse: getComputedStyle(document.querySelector(".feature-carousel")).getPropertyValue("--collapse") };
  });
  const shortened = await measure(page);
  expect(shortened.band.height === pinned.band.height, `画面を低くしても、固定した列の段は変わらないはず: ${pinned.band.height}px → ${shortened.band.height}px`);
  expect(hidden.bottom <= hidden.bandBottom + SUBPIXEL, `確かめる前にボタンを列の裏へ隠すはず: ${JSON.stringify(hidden)}`);
  await pin.focus();
  const focused = await pin.evaluate((element) => element.getBoundingClientRect().top);
  const band = await measure(page);
  expect(focused >= band.band.bottom - SUBPIXEL, `列の裏にあったボタンへフォーカスすると、列の下へ出るはず: ボタン ${focused}px、列の下端 ${band.band.bottom}px`);
  await step(`${device.name}で固定した丸「メール返信」を押し、列の裏にあるボタン「最新の履歴を取得」へフォーカス（高さ ${Math.min(device.height, FOCUS_CHECK_HEIGHT)}px）→ 列の下へ出る（${Math.round(focused)}px ≥ ${Math.round(band.band.bottom)}px）`, { screen: "runs", fullPage: false });

  await page.setViewportSize({ width: device.width, height: device.height });
  const all = historyRequest(page);
  await page.getByRole("radio", { name: "すべて", exact: true }).check();
  await all;
}

function showFullAppList(page) {
  return page.evaluate(({ count, names }) => {
    const track = document.querySelector(".feature-carousel__track");
    const sample = track.lastElementChild;
    while (track.childElementCount < count + 1) {
      const card = sample.cloneNode(true);
      const input = card.querySelector("input");
      input.removeAttribute("name");
      input.checked = false;
      card.querySelector(".feature-carousel__name").textContent = names[track.childElementCount % names.length];
      track.append(card);
    }
    document.documentElement.style.lineBreak = "strict";
    window.dispatchEvent(new Event("resize"));
  }, { count: FULL_APP_COUNT, names: LONGEST_APP_NAMES });
}

async function checkFullAppList(page, cdp, device, { step, expectNoProblems }) {
  await page.setViewportSize({ width: device.width, height: device.height });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: device.insets });
  await openRuns(page);
  await showFullAppList(page);
  await nextFrames(page);
  expectNoProblems(`App ${FULL_APP_COUNT} 個、${device.name}、広がった列`, await carouselProblems(page, device));
  await step(`App が ${FULL_APP_COUNT} 個のとき、${device.name}で開く → 名前が切れずに並ぶ${device.fitsAll ? "（全部収まる）" : "（横に送ると最後まで届く）"}`, { screen: "runs", fullPage: false });
  await scrollPast(page, PAST_PX, 1);
  expectNoProblems(`App ${FULL_APP_COUNT} 個、${device.name}、固定した列`, await carouselProblems(page, device));
  await selectionSettled(page);
  await step(`App が ${FULL_APP_COUNT} 個のとき、${device.name}で ${PAST_PX}px スクロール → 丸の列に縮み、選んだ丸の輪が見える`, { screen: "runs", fullPage: false });
}

export default async function runsFeatureCarousel({ page, run, step, login, signedInHome, seed, expect, expectNoProblems }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証カルーセル園", role: "owner", name: "検証 カルーセル" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await generateReply(page);
  await step("mail › ボタン「返信文面を生成」→ 履歴の元になる実行を1件作る", { screen: "mail" });

  const opened = await assertStillOnLoad(page, "feature-carousel-selected", {
    load: () => page.goto("/runs"),
    loaded: () => page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first().waitFor(),
  });
  await step(`runs を開く → 履歴の読み込み完了まで、選んだ丸の印は1フレームも動かない（${opened.frames} フレーム）`, { screen: "runs", fullPage: false });

  const cdp = await page.context().newCDPSession(page);
  for (const device of DEVICES) await checkDevice(page, cdp, device, { step, expect, expectNoProblems });

  for (const device of DEVICES) await checkFullAppList(page, cdp, device, { step, expectNoProblems });

  await page.setViewportSize({ width: 320, height: 640 });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: NO_INSETS });
  await page.emulateMedia({ colorScheme: "dark" });
  await openRuns(page);
  await scrollPast(page, PAST_PX, 1);
  await step("ダークモードの幅320で固定した列 → 選んだ丸「すべて」の輪が背景と分かれて見える", { screen: "runs", fullPage: false });

  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await openRuns(page);
  const reduced = await measure(page);
  expect(reduced.collapse === 1, `reduced-motion では最初から縮んだ形のはず: ${reduced.collapse}`);
  expect(Math.abs(reduced.carouselHeight - reduced.band.height) <= SUBPIXEL, `reduced-motion では空きを残さないはず: ${JSON.stringify(reduced)}`);
  await page.evaluate((y) => window.scrollTo(0, y), PAST_PX);
  await nextFrames(page);
  const scrolled = await measure(page);
  expect(scrolled.collapse === 1 && Math.abs(scrolled.band.height - reduced.band.height) <= SUBPIXEL, `reduced-motion ではスクロールしても形が変わらないはず: ${JSON.stringify(scrolled)}`);
  await step(`reduced-motion で runs を幅320で開き、${PAST_PX}px スクロール → 最初から丸の列で、高さ ${Math.round(scrolled.band.height)}px のまま`, { screen: "runs", fullPage: false });
}
