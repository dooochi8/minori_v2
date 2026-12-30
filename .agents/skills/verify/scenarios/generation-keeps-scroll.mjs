import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { holdAcceptance } from "./support/held-acceptance.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "nurie"];

const TARGETS = Object.freeze([
  { screen: "mail", path: "/ai/mail", inputHeading: "返信の材料を入力", button: "返信文面を生成", label: "下書きを作っています", finished: "下書きを保存しました。", discards: false },
  { screen: "nurie", path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", button: "ぬりえを生成", label: "画像を作っています", finished: "PNGをダウンロード", discards: true },
]);
const VIEWPORTS = Object.freeze([{ width: 390, height: 844 }, { width: 1280, height: 800 }]);
const isRunStatus = (url) => /\/api\/v1\/ai-runs\/[^/]+$/u.test(url.pathname);

async function holdRunStatus(page) {
  const held = Promise.withResolvers();
  const asked = Promise.withResolvers();
  await page.route(isRunStatus, async (route) => {
    asked.resolve();
    await held.promise;
    return route.continue();
  });
  return { asked: asked.promise, release: held.resolve, dispose: () => page.unroute(isRunStatus) };
}

function readPosition(page) {
  return page.evaluate(() => {
    const box = document.querySelector(".generation-progress")?.getBoundingClientRect();
    const navigation = document.querySelector(".bottom-navigation")?.getBoundingClientRect();
    const visibleBottom = navigation !== undefined && navigation.height > 0 ? navigation.top : innerHeight;
    return {
      scrollY: Math.round(scrollY),
      progress: box === undefined ? null : { top: Math.round(box.top), bottom: Math.round(box.bottom) },
      shown: box !== undefined && box.top >= 0 && box.bottom <= visibleBottom,
    };
  });
}

async function leaveForHome(page, target) {
  await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
  if (target.discards) await page.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 5_000 });
}

export default async function generationKeepsScroll({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "位置ひかり園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    for (const target of TARGETS) {
      const where = `${target.screen}（幅 ${viewport.width}）`;
      const heading = page.getByRole("heading", { name: target.inputHeading, exact: true });
      await page.goto(target.path);
      await heading.waitFor();
      await COMPOSE_FILLS[target.screen](page);
      await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
      await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
      const generate = page.getByRole("button", { name: target.button, exact: true });
      await generate.waitFor();
      await settleMotion(page);

      const acceptance = await holdAcceptance(page);
      const status = await holdRunStatus(page);
      await generate.click();
      const progress = page.locator(".generation-progress");
      await progress.getByText(target.label, { exact: true }).waitFor();
      const line = await progress.elementHandle();
      const pressed = await readPosition(page);
      expect(pressed.shown, `${where}: 生成ボタンを押したら「${target.label}」が画面の中に見えるはず: ${JSON.stringify(pressed)}`);
      expect(pressed.scrollY > 0, `${where}: 画面を下へ送った位置で確かめるはず: ${JSON.stringify(pressed)}`);
      await step(`${where} › ボタン「${target.button}」→ 「${target.label}」が見える（上端 ${pressed.progress.top}px、画面の位置 ${pressed.scrollY}px）`, { screen: target.screen, fullPage: false });

      expect((await acceptance.release()).status() === 202, `${where}: 生成の受付は202のはず`);
      await page.waitForURL((url) => url.searchParams.has("runId"));
      await status.asked;
      const accepted = await readPosition(page);
      expect(accepted.scrollY === pressed.scrollY && accepted.shown, `${where}: 受け付けても画面の位置を変えず、「${target.label}」が見えたままのはず: ${JSON.stringify({ pressed, accepted })}`);
      expect(await line.evaluate((element) => element.isConnected), `${where}: 受け付けたあとも同じ表示を続け、経過秒を0に戻さないはず`);
      await step(`${where} › 受付 → 画面の位置は ${accepted.scrollY}px のまま、「${target.label}」が見えている`, { screen: target.screen, fullPage: false });

      status.release();
      await progress.waitFor({ state: "detached" });
      await page.locator(".compose-layout__result").getByText(target.finished, { exact: true }).waitFor();
      const done = await readPosition(page);
      expect(done.scrollY === pressed.scrollY, `${where}: 生成が終わっても画面の位置を変えないはず: ${JSON.stringify({ pressed, done })}`);
      await acceptance.dispose();
      await status.dispose();
      const saved = page.url();

      await leaveForHome(page, target);
      await signedInHome();
      await page.goBack();
      await heading.waitFor();
      const back = await readPosition(page);
      expect(page.url() === saved && back.scrollY === 0, `${where}: 「戻る」で開いた結果は一番上から見せるはず: ${JSON.stringify(back)}`);
      await page.goto(saved);
      await heading.waitFor();
      const reopened = await readPosition(page);
      expect(reopened.scrollY === 0, `${where}: 開き直した結果は一番上から見せるはず: ${JSON.stringify(reopened)}`);
      await step(`${where} › 完了まで位置は ${done.scrollY}px のまま。ホームから「戻る」と開き直しは、これまでどおり一番上から`, { screen: target.screen, fullPage: false });
    }
  }
}
