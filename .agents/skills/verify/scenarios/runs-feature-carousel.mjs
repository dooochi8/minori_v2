import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-results";
export const screens = ["mail", "runs"];

const DEVICES = Object.freeze([
  { name: "幅320", width: 320, height: 640, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { name: "iPhone 17 Pro 縦", width: 402, height: 874, insets: { top: 62, right: 0, bottom: 34, left: 0 } },
  { name: "幅1280", width: 1280, height: 800, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
]);

const HALFWAY_PX = 48;
const PAST_PX = 240;
const TOLERANCE = 0.5;
const TOUCH_TARGET = 44;

function historyRequest(page) {
  return page.waitForResponse((response) =>
    /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname) && response.request().method() === "GET");
}

function selectionSettled(page) {
  return page.waitForFunction(() => {
    const ring = document.querySelector(".feature-carousel__selected");
    const item = document.querySelector(".feature-carousel__input:checked")?.closest(".feature-carousel__item");
    if (!ring || !item) return false;
    const ringRect = ring.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    return ringRect.left >= itemRect.left - 4 && ringRect.right <= itemRect.right + 4 && ringRect.top >= itemRect.top - 4 && ringRect.bottom <= itemRect.bottom + 4;
  }, null, { timeout: 3000 });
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

async function scrollPast(page, distance) {
  const { originTop, stickyTop } = await measure(page);
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, originTop - stickyTop + distance));
  await page.waitForFunction((expected) => {
    const value = Number.parseFloat(getComputedStyle(document.querySelector(".feature-carousel")).getPropertyValue("--collapse"));
    return Math.abs(value - expected) < 0.05;
  }, Math.min(1, distance / 96));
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
  expect(resting.collapse === 0 || Number.isNaN(resting.collapse), `上端では広がった形のはず: ${JSON.stringify(resting)}`);
  expect(resting.item.height > 80, `上端ではカードの形のはず: ${JSON.stringify(resting.item)}`);
  await step(`runs を${device.name}で開く → AI App のカードが横に並ぶ`, { screen: "runs", fullPage: false });

  await scrollPast(page, HALFWAY_PX);
  const halfway = await measure(page);
  expect(halfway.collapse > 0.3 && halfway.collapse < 0.7, `途中では半分ほど縮むはず: ${halfway.collapse}`);
  await step(`${device.name}で ${HALFWAY_PX}px スクロール → カードが縮む途中（--collapse ${halfway.collapse.toFixed(2)}）`, { screen: "runs", fullPage: false });

  await scrollPast(page, PAST_PX);
  const pinned = await measure(page);
  const problems = [];
  if (pinned.collapse !== 1) problems.push(`縮み切っていない: ${pinned.collapse}`);
  if (Math.abs(pinned.band.top - device.insets.top) > TOLERANCE) problems.push(`列の上端がセーフエリアの下端と合わない: ${pinned.band.top}px`);
  if (pinned.item.height < TOUCH_TARGET - TOLERANCE || pinned.item.width < TOUCH_TARGET - TOLERANCE) problems.push(`丸が 44px 未満: ${JSON.stringify(pinned.item)}`);
  if (!pinned.itemOnTop) problems.push("固定した丸の上に別の要素が重なっている");
  if (/rgba\(.*, 0\)|transparent/u.test(pinned.bandBackground)) problems.push(`列の背景が透けている: ${pinned.bandBackground}`);
  expectNoProblems(`固定した列: ${device.name}`, problems);
  await step(`${device.name}で ${PAST_PX}px スクロール → 色つきの丸の列が上端（${device.insets.top}px）に固定、丸 ${Math.round(pinned.item.width)}px`, { screen: "runs", fullPage: false });

  const mail = historyRequest(page);
  await page.getByRole("radio", { name: "メール返信", exact: true }).check();
  const mailUrl = new URL((await mail).url());
  expect(mailUrl.searchParams.get("feature") === "mail", `固定した丸から AI App の条件を送るはず: ${mailUrl.search}`);
  await selectionSettled(page);
  const link = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first();
  await link.waitFor();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await link.focus();
  const focused = await link.evaluate((element) => element.getBoundingClientRect().top);
  const band = await measure(page);
  expect(focused >= band.band.bottom - TOLERANCE, `フォーカスした行が固定した列の下に隠れる: 行 ${focused}px、列の下端 ${band.band.bottom}px`);
  await step(`${device.name}で固定した丸「メール返信」を押し、1行目へフォーカス → 行は列の下（${Math.round(focused)}px ≥ ${Math.round(band.band.bottom)}px）`, { screen: "runs", fullPage: false });

  const all = historyRequest(page);
  await page.getByRole("radio", { name: "すべて", exact: true }).check();
  await all;
}

export default async function runsFeatureCarousel({ page, run, step, login, signedInHome, seed, expect, expectNoProblems }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証カルーセル園", role: "owner", name: "検証 カルーセル" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await generateReply(page);
  await step("mail › ボタン「返信文面を生成」→ 履歴の元になる実行を1件作る", { screen: "mail" });

  const cdp = await page.context().newCDPSession(page);
  for (const device of DEVICES) await checkDevice(page, cdp, device, { step, expect, expectNoProblems });

  await page.setViewportSize({ width: 320, height: 640 });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: DEVICES[0].insets });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openRuns(page);
  const reduced = await measure(page);
  expect(reduced.collapse === 1, `reduced-motion では最初から縮んだ形のはず: ${reduced.collapse}`);
  expect(Math.abs(reduced.carouselHeight - reduced.band.height) <= TOLERANCE, `reduced-motion では空きを残さないはず: ${JSON.stringify(reduced)}`);
  await step("reduced-motion で runs を幅320で開く → 最初から丸の列で、スクロールしても形が変わらない", { screen: "runs", fullPage: false });
}
