export const feature = "home-shell";
export const screens = ["home", "mail", "runs"];

const SLOW_PLAYBACK = 0.05;

function animationOf(locator, pseudo = null) {
  return locator.evaluate((element, pseudoElement) => {
    const style = getComputedStyle(element, pseudoElement);
    return { name: style.animationName, duration: style.animationDuration, delay: style.animationDelay };
  }, pseudo);
}

function freezeAt(locator, progress) {
  return locator.evaluate((element, ratio) => element.getAnimations({ subtree: true }).map((animation) => {
    animation.pause();
    const { delay, duration } = animation.effect.getTiming();
    animation.currentTime = delay + duration * ratio;
    return animation.animationName;
  }), progress);
}

function finishAll(locator) {
  return locator.evaluate((element) => {
    for (const animation of element.getAnimations({ subtree: true })) animation.finish();
  });
}

export default async function motionEntrance({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証ひだまり園", role: "owner", name: "検証 動き" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const main = page.locator("main#main-content");
  const navigation = page.getByRole("navigation").filter({ visible: true });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");

  const home = await animationOf(main);
  expect(home.name === "motion-rise" && home.duration === "0.2s", `本文は 200ms の motion-rise で入るはず: ${JSON.stringify(home)}`);

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();

  await cdp.send("Animation.setPlaybackRate", { playbackRate: SLOW_PLAYBACK });
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  const frame = page.locator(".text-draft-editor-frame");
  await frame.waitFor({ timeout: 60_000 });
  const draft = await animationOf(frame);
  expect(draft.name === "motion-rise" && draft.duration === "0.25s", `生成した下書きは 250ms の motion-rise で入るはず: ${JSON.stringify(draft)}`);
  expect((await freezeAt(frame, 0.1)).includes("motion-rise"), "生成した下書きの動きが途中で止められない");
  await step("mail › ボタン「返信文面を生成」→ 下書きの欄が下から現れる途中（10%）", { screen: "mail" });
  await finishAll(frame);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("明日の遠足の持ち物を教えてください。");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: SLOW_PLAYBACK });
  await navigation.getByRole("link", { name: "AI結果", exact: true }).click();
  const leaveDialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await leaveDialog.waitFor();
  const dialog = await animationOf(leaveDialog);
  const backdrop = await animationOf(leaveDialog, "::backdrop");
  expect(dialog.name === "motion-lift" && dialog.duration === "0.2s", `確認ダイアログは 200ms の motion-lift で入るはず: ${JSON.stringify(dialog)}`);
  expect(backdrop.name === "motion-fade", `確認ダイアログの背景は motion-fade で暗くなるはず: ${JSON.stringify(backdrop)}`);
  expect((await freezeAt(leaveDialog, 0.1)).includes("motion-lift"), "確認ダイアログの動きが途中で止められない");
  await step("mail › 入力中にナビ「AI結果」→ 確認ダイアログが浮き上がる途中（10%）", { screen: "mail" });
  await finishAll(leaveDialog);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await leaveDialog.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/runs");

  const history = page.getByRole("list", { name: "AI実行履歴" });
  const firstItem = history.getByRole("listitem").first();
  await firstItem.waitFor();
  const item = await animationOf(firstItem);
  expect(item.name === "motion-rise" && item.duration === "0.2s" && item.delay === "0s", `AI結果の1行目は遅れなしの motion-rise で入るはず: ${JSON.stringify(item)}`);
  const stagger = await page.evaluate(() => {
    const list = document.createElement("ul");
    for (let index = 0; index < 6; index += 1) {
      const row = document.createElement("li");
      row.className = "ai-results-history__item";
      list.append(row);
    }
    document.body.append(list);
    const delays = [...list.children].map((row) => getComputedStyle(row).animationDelay);
    list.remove();
    return delays;
  });
  expect(stagger.join(",") === "0s,0.04s,0.08s,0.12s,0.16s,0s", `行は5行目まで 40ms ずつ遅れ、6行目からは遅れないはず: ${stagger.join(",")}`);

  await cdp.send("Animation.setPlaybackRate", { playbackRate: SLOW_PLAYBACK });
  await navigation.getByRole("link", { name: "ホーム", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  expect((await freezeAt(main, 0.1)).includes("motion-rise"), "ホームの本文の動きが途中で止められない");
  await step("ナビ「ホーム」→ 本文が下からふわっと入る途中（10%）", { screen: "home" });
  await finishAll(main);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/runs");
  await firstItem.waitFor();
  const reducedMain = await animationOf(main);
  const reducedItem = await animationOf(firstItem);
  expect(reducedMain.name === "motion-fade" && reducedItem.name === "motion-fade", `reduced-motion では本文と行は透明度だけで入るはず: ${JSON.stringify({ reducedMain, reducedItem })}`);
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("明日の遠足の持ち物を教えてください。");
  await navigation.getByRole("link", { name: "ホーム", exact: true }).click();
  await leaveDialog.waitFor();
  const reducedDialog = await animationOf(leaveDialog);
  expect(reducedDialog.name === "motion-fade", `reduced-motion では確認ダイアログも透明度だけで入るはず: ${JSON.stringify(reducedDialog)}`);
  await step("reduced-motion の mail › 確認ダイアログは位置を動かさない", { screen: "mail" });
  await leaveDialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await leaveDialog.waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await cdp.detach();
}
