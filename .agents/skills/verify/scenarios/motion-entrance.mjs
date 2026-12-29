export const feature = "home-shell";
export const screens = ["home", "mail", "runs"];

const SLOW_PLAYBACK = 0.05;
const MIDWAY = 0.1;
const REPLY = { originalEmail: "園庭開放は中止です。振替日は未定です。", replyPoints: "了解した。振替日が決まってから案内する。" };

function animationOf(locator, pseudo = null) {
  return locator.evaluate((element, pseudoElement) => {
    const style = getComputedStyle(element, pseudoElement);
    return { name: style.animationName, duration: style.animationDuration };
  }, pseudo);
}

function runningAnimations(locator) {
  return locator.evaluate((element) => element.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSAnimation && animation.playState === "running").map((animation) => animation.animationName));
}

function finiteAnimations(locator) {
  return locator.evaluateHandle((element) => element.getAnimations({ subtree: true }).filter((animation) => Number.isFinite(animation.effect.getComputedTiming().endTime)));
}

function tokenSeconds(page, token) {
  return page.evaluate((name) => `${Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue(name), 10) / 1000}s`, token);
}

async function captureMidway({ cdp, step }, trigger, locator, expectedName, label, screen) {
  await cdp.send("Animation.setPlaybackRate", { playbackRate: SLOW_PLAYBACK });
  try {
    await trigger();
    await locator.waitFor({ timeout: 60_000 });
    const entrance = await finiteAnimations(locator);
    const names = await entrance.evaluate((animations, ratio) => {
      for (const animation of animations) {
        animation.pause();
        const { delay, duration } = animation.effect.getTiming();
        animation.currentTime = delay + duration * ratio;
      }
      return animations.map((animation) => animation.animationName);
    }, MIDWAY);
    await step(label, { screen });
    await entrance.evaluate((animations) => {
      for (const animation of animations) animation.finish();
    });
    return names.includes(expectedName);
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  }
}

async function generateReply(page) {
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill(REPLY.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(REPLY.replyPoints);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  return () => page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
}

async function waitForSavedDraft(page) {
  await page.getByRole("region", { name: "下書きの編集と保存" }).getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
}

export default async function motionEntrance({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証ひだまり園", role: "owner", name: "検証 動き" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  const tools = { cdp, step };
  const main = page.getByRole("main");
  const navigation = page.getByRole("navigation").filter({ visible: true });
  const history = page.getByRole("list", { name: "AI実行履歴" });
  const leaveDialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  const draftFrame = page.locator("fieldset").filter({ has: page.getByRole("region", { name: "下書きの編集と保存" }) });
  const [fast, base, slow] = await Promise.all(["--motion-fast", "--motion-base", "--motion-slow"].map((token) => tokenSeconds(page, token)));

  const home = await animationOf(main);
  expect(home.name === "motion-fade" && home.duration === fast, `本文は --motion-fast の透明度だけで入るはず: ${JSON.stringify(home)}`);

  const generate = await generateReply(page);
  expect(await captureMidway(tools, generate, draftFrame, "motion-rise", "mail › ボタン「返信文面を生成」→ 下書きの欄が下から現れる途中（10%）", "mail"), "生成した下書きの欄に motion-rise がない");
  const draft = await animationOf(draftFrame);
  expect(draft.name === "motion-rise" && draft.duration === slow, `生成した下書きは --motion-slow の motion-rise で入るはず: ${JSON.stringify(draft)}`);
  await waitForSavedDraft(page);
  await (await generateReply(page))();
  await waitForSavedDraft(page);

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill(REPLY.originalEmail);
  expect(await captureMidway(tools, () => navigation.getByRole("link", { name: "AI結果", exact: true }).click(), leaveDialog, "motion-lift", "mail › 入力中にナビ「AI結果」→ 確認ダイアログが浮き上がる途中（10%）", "mail"), "確認ダイアログに motion-lift がない");
  const dialog = await animationOf(leaveDialog);
  const backdrop = await animationOf(leaveDialog, "::backdrop");
  expect(dialog.name === "motion-lift" && dialog.duration === base, `確認ダイアログは --motion-base の motion-lift で入るはず: ${JSON.stringify(dialog)}`);
  expect(backdrop.name === "motion-fade" && backdrop.duration === base, `確認ダイアログの背景は --motion-base の motion-fade で暗くなるはず: ${JSON.stringify(backdrop)}`);
  await leaveDialog.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/runs");

  const items = history.getByRole("listitem");
  await items.nth(1).waitFor();
  const list = await animationOf(history);
  expect(list.name === "motion-rise" && list.duration === base, `AI結果の一覧は --motion-base の motion-rise で入るはず: ${JSON.stringify(list)}`);
  expect((await animationOf(items.first())).name === "none", "AI結果の行には一覧と別の動きを付けないはず");
  await items.nth(1).getByRole("button", { name: "メール返信をピン留め", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "をピン留めしました。" }).waitFor();
  await items.first().getByText("ピン留め", { exact: true }).waitFor();
  const afterPin = await runningAnimations(history);
  expect(afterPin.length === 0, `ピン留めで並びが変わっても、一覧と行は入りの動きをやり直さないはず: ${afterPin.join(",")}`);
  await step("runs › 2行目をピン留め → 先頭へ移り、入りの動きはやり直さない", { screen: "runs" });

  expect(await captureMidway(tools, async () => {
    await navigation.getByRole("link", { name: "ホーム", exact: true }).click();
    await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  }, main, "motion-fade", "ナビ「ホーム」→ 本文が透明度だけで入る途中（10%）", "home"), "ホームの本文に motion-fade がない");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/runs");
  await items.first().waitFor();
  const reducedList = await animationOf(history);
  expect(reducedList.name === "motion-fade", `reduced-motion では一覧は透明度だけで入るはず: ${JSON.stringify(reducedList)}`);
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill(REPLY.originalEmail);
  await navigation.getByRole("link", { name: "ホーム", exact: true }).click();
  await leaveDialog.waitFor();
  const reducedDialog = await animationOf(leaveDialog);
  const reducedBackdrop = await animationOf(leaveDialog, "::backdrop");
  expect(reducedDialog.name === "motion-fade" && reducedBackdrop.name === "motion-fade", `reduced-motion では確認ダイアログと背景は透明度だけで入るはず: ${JSON.stringify({ reducedDialog, reducedBackdrop })}`);
  await step("reduced-motion の mail › 確認ダイアログは位置を動かさない", { screen: "mail" });
  await cdp.detach();
}
