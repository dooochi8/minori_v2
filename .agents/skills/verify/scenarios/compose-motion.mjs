import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["mail"];

const PRIVATE_EMAIL = "山田様\n明日のお迎えは祖母が行きます。何かあれば090-1234-5678へ連絡ください。";
const REPLY_POINTS = "了解した。振替日が決まってから案内する。";
const CLOSE_LIMIT_MS = 400;
const STAGGERED = ":scope > :is(h2, p:not([role]), fieldset, .text-draft-editor__field, .text-draft-editor__actions)";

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

function seconds(value) {
  return value.endsWith("ms") ? Number.parseFloat(value) / 1000 : Number.parseFloat(value);
}

function staggerTimings(editor, selector) {
  return editor.evaluate((element, staggered) => [...element.querySelectorAll(staggered)].map((child) => {
    const style = getComputedStyle(child);
    return { index: [...element.children].indexOf(child), name: style.animationName, duration: style.animationDuration, delay: style.animationDelay };
  }), selector);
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
    const seen = { closing: false, backdrop: null, transform: null, clickedAt: null, removedAfter: null };
    const target = document.querySelector(".compose-dialog");
    target.addEventListener("click", () => { seen.clickedAt ??= performance.now(); }, { capture: true });
    new MutationObserver((_, observer) => {
      if (!seen.closing && target.hasAttribute("data-closing")) {
        seen.closing = true;
        const style = getComputedStyle(target, "::backdrop");
        seen.backdrop = { name: style.animationName, duration: style.animationDuration };
      }
      if (seen.closing && seen.transform === null && target.isConnected) {
        const transform = getComputedStyle(target).transform;
        if (transform !== "none") seen.transform = transform;
      }
      if (!target.isConnected) {
        seen.removedAfter = performance.now() - (seen.clickedAt ?? performance.now());
        observer.disconnect();
      }
    }).observe(document.body, { attributes: true, childList: true, subtree: true });
    window.__composeLeaveClose = seen;
  });
  await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await page.locator(".compose-dialog").waitFor({ state: "detached", timeout: 2_000 });
  const seen = await page.evaluate(() => window.__composeLeaveClose);
  return { closingObserved: seen.closing, backdrop: seen.backdrop, movedWhileClosing: seen.transform !== null, closedWithin: seen.removedAfter ?? Number.POSITIVE_INFINITY, url: new URL(page.url()).pathname, input: await page.getByLabel("受信したメール").inputValue() };
}

export default async function composeMotion({ page, run, step, login, signedInHome, seed, expect, expectNoProblems }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証こもれび園", role: "owner", name: "検証 作成の動き" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  const navigation = page.getByRole("navigation").filter({ visible: true });
  const [base, close, stagger, shimmer] = await Promise.all(["--motion-base", "--motion-close", "--motion-stagger", "--motion-shimmer"].map((token) => tokenSeconds(page, token)));

  const hints = await fillAndConfirm(page);
  const drop = await animationOf(hints);
  expect(drop.name === "motion-drop" && drop.duration === base, `伏せ字のヒントは --motion-base の motion-drop で下りてくるはず: ${JSON.stringify(drop)}`);
  await step("mail › ボタン「確認へ進む」→ 伏せ字のヒントが軽く下りてくる", { screen: "mail" });

  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  let releaseAcceptance = () => undefined;
  const acceptanceHeld = new Promise((resolve) => { releaseAcceptance = resolve; });
  await page.route("**/ai-runs", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await acceptanceHeld;
    return route.continue();
  });
  const result = page.locator(".compose-layout__result");
  const accepted = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.locator(".compose-layout__result[data-busy]").waitFor({ timeout: 5_000 });
  const progress = result.locator(".generation-progress");
  await progress.getByText("下書きを作っています", { exact: true }).waitFor();
  const sweep = await animationOf(progress.locator(".generation-progress__label"), "::after");
  const elapsed = progress.locator(".generation-progress__elapsed");
  expect(await elapsed.textContent() === "0秒", `経過秒は0秒から数えるはず: ${await elapsed.textContent()}`);
  await elapsed.getByText("1秒", { exact: true }).waitFor({ timeout: 3_000 });
  await step("mail › ボタン「返信文面を生成」→ 結果を待つ間、「下書きを作っています」に光が流れ、経過秒が進む", { screen: "mail" });
  releaseAcceptance();
  expect(sweep.name === "motion-shimmer" && sweep.duration === shimmer, `生成を待つ間、「下書きを作っています」の上を --motion-shimmer の motion-shimmer の光が流れるはず: ${JSON.stringify(sweep)}`);
  expect(await elapsed.getAttribute("aria-hidden") === "true", "毎秒変わる経過秒は読み上げの通知に流さない");
  expect(await result.evaluate((element) => getComputedStyle(element, "::before").content) === "none", "枠の後ろで脈打つ光は重ねない");
  expect((await accepted).status() === 202, "生成の受付は202のはず");
  await page.unroute("**/ai-runs");

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
  expect(await result.getAttribute("data-busy") === null && await progress.count() === 0, "結果が出たら生成中の表示を消すはず");
  const timings = await staggerTimings(editor, STAGGERED);
  const staggered = timings.length >= 4 && timings.every((timing) => timing.name === "motion-fade" && timing.duration === base && Math.abs(seconds(timing.delay) - Math.min(timing.index, 7) * seconds(stagger)) < 0.001);
  expect(staggered, `下書きの段落は上から ${stagger} ずつ遅れて motion-fade で現れるはず（欄そのものは motion-rise で上がる）: ${JSON.stringify(timings)}`);
  const notices = await editor.evaluate((element) => [...element.querySelectorAll(":scope > [role]")].map((child) => getComputedStyle(child).animationName));
  expect(notices.every((name) => name === "none"), `あとから出る通知は時間差で遅らせないはず: ${JSON.stringify(notices)}`);
  await settleMotion(page);

  const regionsBefore = await liveRegions(editor);
  const copySubject = editor.getByRole("button", { name: "件名をコピー", exact: true });
  const widthBefore = (await copySubject.boundingBox()).width;
  await copySubject.click();
  await copySubject.locator(".copy-label[data-copied]").waitFor();
  const shown = await copySubject.evaluate((button) => [...button.querySelectorAll(".copy-label__idle, .copy-label__done")].map((layer) => ({ text: layer.textContent, opacity: getComputedStyle(layer).opacity })));
  expect(JSON.stringify(shown.map((layer) => layer.opacity)) === JSON.stringify(["0", "1"]) && shown[1].text === "コピーしました", `コピー後に見える文字は「コピーしました」のはず: ${JSON.stringify(shown)}`);
  expect(Math.abs((await copySubject.boundingBox()).width - widthBefore) < 0.5, "コピーの前後でボタンの幅は変わらないはず");
  const stroke = await animationOf(copySubject.locator(".copy-label__stroke").first());
  const secondStroke = await animationOf(copySubject.locator(".copy-label__stroke--long"));
  const drawn = seconds(stroke.duration) + seconds(secondStroke.duration);
  expect(stroke.name === "motion-draw" && secondStroke.name === "motion-draw" && Math.abs(drawn - seconds(base)) < 0.001 && secondStroke.delay === stroke.duration, `チェックは2画を続けて --motion-base で描くはず: ${JSON.stringify({ stroke, secondStroke })}`);
  expect(await copySubject.count() === 1, "コピー後もボタンの読み上げ名は「件名をコピー」のままのはず");
  expect(await liveRegions(editor) === regionsBefore, "コピー後の文言の切り替えで、読み上げる領域を増やさないはず");
  await step("mail › 下書きの「件名をコピー」→ ボタンが「コピーしました」に変わり、チェックが描かれる", { screen: "mail" });

  const closed = await closeLeaveDialog(page, navigation);
  expectNoProblems("離脱確認を閉じる動き", [
    ...(closed.closingObserved ? [] : ["「編集を続ける」の直後に、閉じる途中のダイアログ（data-closing）が見えなかった"]),
    ...(closed.backdrop?.name === "motion-fade-out" && closed.backdrop.duration === close ? [] : [`閉じる途中の背景は --motion-close の motion-fade-out で薄れるはず: ${JSON.stringify(closed.backdrop)}`]),
    ...(closed.movedWhileClosing ? [] : ["閉じる途中のダイアログが沈まなかった（transform が none のまま）"]),
    ...(closed.closedWithin < CLOSE_LIMIT_MS ? [] : [`ダイアログが閉じるまで押してから ${Math.round(closed.closedWithin)}ms かかった`]),
    ...(closed.url === "/ai/mail" && closed.input === PRIVATE_EMAIL ? [] : [`編集を続けたら画面と入力が残るはず: ${JSON.stringify(closed)}`]),
  ]);
  await step("mail › 確認ダイアログの「編集を続ける」→ 少し沈んで消え、入力が残る", { screen: "mail" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedHints = await animationOf(await fillAndConfirm(page));
  expect(reducedHints.name === "motion-fade", `reduced-motion では伏せ字のヒントは透明度だけで出るはず: ${JSON.stringify(reducedHints)}`);
  const reducedClose = await closeLeaveDialog(page, navigation);
  expect(reducedClose.url === "/ai/mail" && reducedClose.input === PRIVATE_EMAIL, `reduced-motion でも「編集を続ける」でダイアログが閉じて入力が残るはず: ${JSON.stringify(reducedClose)}`);
  expect(!reducedClose.movedWhileClosing, "reduced-motion では閉じる途中のダイアログを沈ませないはず");
  await step("reduced-motion の mail › 伏せ字のヒントとダイアログは位置を動かさない", { screen: "mail" });
}
