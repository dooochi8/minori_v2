import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["mail"];

const PRIVATE_EMAIL = "山田様\n明日のお迎えは祖母が行きます。何かあれば090-1234-5678へ連絡ください。";
const REPLY_POINTS = "了解した。振替日が決まってから案内する。";
const ACCEPTANCE_DELAY_MS = 1500;

function animationOf(locator, pseudo = null) {
  return locator.evaluate((element, pseudoElement) => {
    const style = getComputedStyle(element, pseudoElement);
    return { name: style.animationName, duration: style.animationDuration, delay: style.animationDelay };
  }, pseudo);
}

function tokenSeconds(page, token) {
  return page.evaluate((name) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return `${value.endsWith("ms") ? Number.parseFloat(value) / 1000 : Number.parseFloat(value)}s`;
  }, token);
}

function liveRegions(locator) {
  return locator.evaluate((element) => element.querySelectorAll("[role=status], [role=alert], [aria-live]").length);
}

async function fillAndConfirm(page) {
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill(PRIVATE_EMAIL);
  await page.getByLabel("返信で伝える要点").fill(REPLY_POINTS);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  const hints = page.locator(".compose-privacy-hints");
  await hints.waitFor();
  return hints;
}

async function closeLeaveDialog(page, navigation) {
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill(PRIVATE_EMAIL);
  await navigation.getByRole("link", { name: "AI結果", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await dialog.waitFor();
  await settleMotion(page);
  await page.evaluate(() => {
    const seen = { closing: false, backdrop: null, removedAfter: null };
    const started = performance.now();
    const target = document.querySelector(".compose-leave-dialog");
    new MutationObserver((_, observer) => {
      if (!seen.closing && target.hasAttribute("data-closing")) {
        seen.closing = true;
        const style = getComputedStyle(target, "::backdrop");
        seen.backdrop = { name: style.animationName, duration: style.animationDuration };
      }
      if (!target.isConnected) {
        seen.removedAfter = performance.now() - started;
        observer.disconnect();
      }
    }).observe(document.body, { attributes: true, childList: true, subtree: true });
    window.__composeLeaveClose = seen;
  });
  await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await page.locator(".compose-leave-dialog").waitFor({ state: "detached", timeout: 2_000 });
  const seen = await page.evaluate(() => window.__composeLeaveClose);
  const stayedWhileClosing = seen.closing;
  const backdrop = seen.backdrop;
  const closedWithin = seen.removedAfter ?? Number.POSITIVE_INFINITY;
  return { stayedWhileClosing, backdrop, closedWithin, url: new URL(page.url()).pathname, input: await page.getByLabel("受信したメール").inputValue() };
}

export default async function composeMotion({ page, run, step, login, signedInHome, seed, expect, expectNoProblems }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証こもれび園", role: "owner", name: "検証 作成の動き" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  const navigation = page.getByRole("navigation").filter({ visible: true });
  const [fast, base, close, stagger, shimmer] = await Promise.all(["--motion-fast", "--motion-base", "--motion-close", "--motion-stagger", "--motion-shimmer"].map((token) => tokenSeconds(page, token)));

  const hints = await fillAndConfirm(page);
  const drop = await animationOf(hints);
  expect(drop.name === "motion-drop" && drop.duration === base, `伏せ字のヒントは --motion-base の motion-drop で下りてくるはず: ${JSON.stringify(drop)}`);
  await step("mail › ボタン「確認へ進む」→ 伏せ字のヒントが軽く下りてくる", { screen: "mail" });

  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.route("**/ai-runs", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((resolve) => { setTimeout(resolve, ACCEPTANCE_DELAY_MS); });
    return route.continue();
  });
  const result = page.locator(".compose-form__result");
  const accepted = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.locator(".compose-form__result[data-busy]").waitFor({ timeout: 5_000 });
  const glow = await animationOf(result, "::before");
  expect(glow.name === "motion-glow" && glow.duration === shimmer, `生成を待つ間、結果の欄は --motion-shimmer の motion-glow で脈打つはず: ${JSON.stringify(glow)}`);
  await step("mail › ボタン「返信文面を生成」→ 結果を待つ間、結果の欄に日だまりの光が脈打つ", { screen: "mail" });
  expect((await accepted).status() === 202, "生成の受付は202のはず");
  await page.unroute("**/ai-runs");

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
  expect(await result.getAttribute("data-busy") === null, "結果が出たら脈打ちを止めるはず");
  const paragraphs = editor.locator(":scope > *");
  const timings = [];
  for (let index = 0; index < 4; index += 1) timings.push(await animationOf(paragraphs.nth(index)));
  const staggered = timings.every((timing, index) => timing.name === "motion-rise" && timing.duration === base && Number.parseFloat(timing.delay) * 1000 === Math.round(index * Number.parseFloat(stagger) * 1000));
  expect(staggered, `下書きの段落は上から ${stagger} ずつ遅れて motion-rise で現れるはず: ${JSON.stringify(timings)}`);
  await settleMotion(page);

  const regionsBefore = await liveRegions(editor);
  const copySubject = editor.getByRole("button", { name: "件名をコピー", exact: true });
  await copySubject.click();
  await copySubject.getByText("コピーしました", { exact: true }).waitFor();
  const stroke = await animationOf(copySubject.locator(".copy-label__stroke").first());
  const secondStroke = await animationOf(copySubject.locator(".copy-label__stroke--long"));
  expect(stroke.name === "motion-draw" && stroke.duration === fast && secondStroke.delay === fast, `チェックは --motion-fast ずつ2画で描くはず: ${JSON.stringify({ stroke, secondStroke })}`);
  expect(await copySubject.count() === 1, "コピー後もボタンの読み上げ名は「件名をコピー」のままのはず");
  expect(await liveRegions(editor) === regionsBefore, "コピー後の文言の切り替えで、読み上げる領域を増やさないはず");
  await step("mail › 下書きの「件名をコピー」→ ボタンが「コピーしました」に変わり、チェックが描かれる", { screen: "mail" });

  const closed = await closeLeaveDialog(page, navigation);
  expectNoProblems("離脱確認を閉じる動き", [
    ...(closed.stayedWhileClosing ? [] : ["「編集を続ける」の直後に、閉じる途中のダイアログが残っていない"]),
    ...(closed.backdrop?.name === "motion-fade-out" && closed.backdrop.duration === close ? [] : [`閉じる途中の背景は --motion-close の motion-fade-out で薄れるはず: ${JSON.stringify(closed.backdrop)}`]),
    ...(closed.closedWithin < 1_000 ? [] : [`ダイアログが閉じるまで ${closed.closedWithin}ms かかった`]),
    ...(closed.url === "/ai/mail" && closed.input === PRIVATE_EMAIL ? [] : [`編集を続けたら画面と入力が残るはず: ${JSON.stringify(closed)}`]),
  ]);
  await step("mail › 確認ダイアログの「編集を続ける」→ 少し沈んで消え、入力が残る", { screen: "mail" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedHints = await animationOf(await fillAndConfirm(page));
  expect(reducedHints.name === "motion-fade", `reduced-motion では伏せ字のヒントは透明度だけで出るはず: ${JSON.stringify(reducedHints)}`);
  const reducedClose = await closeLeaveDialog(page, navigation);
  expect(reducedClose.url === "/ai/mail" && reducedClose.input === PRIVATE_EMAIL, `reduced-motion でも「編集を続ける」でダイアログが閉じて入力が残るはず: ${JSON.stringify(reducedClose)}`);
  await step("reduced-motion の mail › 伏せ字のヒントとダイアログは位置を動かさない", { screen: "mail" });
}
