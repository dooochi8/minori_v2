import { nextFrames } from "./support/frame-watch.mjs";
import { expectPress, waitForTransform } from "./support/press.mjs";

export const feature = "home-shell";
export const screens = ["home", "seisaku", "runs"];

const GARDEN = "検証かえで園";
const LIFTED = "matrix(1, 0, 0, 1, 0, -2)";
const CARD_PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";
const ROW_PRESSED = "matrix(0.985, 0, 0, 0.985, 0, 0)";
const SURFACE_TRANSITION = "transform 0.1s cubic-bezier(0.23, 1, 0.32, 1), box-shadow 0.1s cubic-bezier(0.23, 1, 0.32, 1)";

async function transitionOf(surface) {
  return surface.evaluate((element) => {
    const style = getComputedStyle(element);
    const durations = style.transitionDuration.split(", ");
    const easings = style.transitionTimingFunction.split(/,\s*(?![^()]*\))/u);
    return style.transitionProperty.split(", ").map((property, index) => `${property} ${durations[index % durations.length]} ${easings[index % easings.length]}`).join(", ");
  });
}

async function shadowChanges(page, surface, before) {
  const handle = await surface.elementHandle();
  return page
    .waitForFunction(([element, value]) => getComputedStyle(element).boxShadow !== value, [handle, before], { timeout: 2000 })
    .then(() => true, () => false)
    .finally(() => handle.dispose());
}

async function shadowOf(surface) {
  return surface.evaluate((element) => getComputedStyle(element).boxShadow);
}

async function checkSurface(tools, { surface, target, name, screen, pressed, reduced }) {
  const { page, expect, step } = tools;
  await page.mouse.move(0, 0);
  await target.scrollIntoViewIfNeeded();
  if (!reduced) {
    const transition = await transitionOf(surface);
    expect(transition === SURFACE_TRANSITION, `${name}: 浮き上がりと縮みの動きは --motion-fast の --ease-out のはず: ${transition}`);
  }
  expect(await waitForTransform(page, surface, "none"), `${name}: 触れていないときは動かないはず`);
  const resting = await shadowOf(surface);
  const box = await target.boundingBox();
  expect(box !== null, `${name}: 位置が取れない`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  expect(await target.evaluate((element) => element.matches(":hover")), `${name}: マウスが乗っていない`);
  await nextFrames(page);
  const hoverTransform = reduced ? "none" : LIFTED;
  expect(await waitForTransform(page, surface, hoverTransform), `${name}: マウスを乗せたときの transform が ${hoverTransform} にならない`);
  if (!reduced) {
    expect(await shadowChanges(page, surface, resting), `${name}: マウスを乗せても影が変わらない`);
    await step(`${screen} › ${name}にマウスを乗せる → 2px 浮いて影が深くなる`, { screen, fullPage: false });
  }
  const pressTransform = reduced ? "none" : pressed;
  const label = reduced ? `reduced-motion の ${screen} › ${name}を押している間 → 浮かず縮まない` : `${screen} › ${name}を押している間 → 少し縮む`;
  await expectPress(tools, target, `${screen} › ${name}`, { expected: pressTransform, active: true, surface }, { label, screen });
}

async function generateSeisaku(page) {
  await page.goto("/ai/seisaku");
  await page.getByRole("heading", { name: "製作の材料を入力", exact: true }).waitFor();
  await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
  await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
  await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
  await page.getByRole("region", { name: "下書きの編集と保存" }).getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
}

export default async function cardPress({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const tools = { page, expect, step };
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();

  const card = page.locator(".ai-app-card", { has: page.getByRole("link", { name: "入力画面を開く" }) }).first();
  const action = card.getByRole("link", { name: "入力画面を開く" });
  await action.waitFor();
  await checkSurface(tools, { surface: card, target: action, name: "Appのカードの「入力画面を開く」", screen: "home", pressed: CARD_PRESSED, reduced: false });

  const favorite = card.locator(".home-favorite button").first();
  await page.mouse.move(0, 0);
  expect(await waitForTransform(page, card, "none"), "home › カードから離れたら元に戻るはず");
  const restingCard = await shadowOf(card);
  await favorite.hover();
  expect(await favorite.evaluate((element) => element.matches(":hover")), "home › お気に入りのボタンにマウスが乗っていない");
  await nextFrames(page);
  expect(await card.evaluate((element) => getComputedStyle(element).transform) === "none" && await shadowOf(card) === restingCard, "home › カードのお気に入りのボタンに乗せてもカードは浮かないはず");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await checkSurface(tools, { surface: card, target: action, name: "Appのカードの「入力画面を開く」", screen: "home", pressed: CARD_PRESSED, reduced: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await generateSeisaku(page);
  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" });
  const row = history.locator(".ai-results-history__item").first();
  const link = row.locator(".ai-results-history__link");
  await link.waitFor();
  await checkSurface(tools, { surface: row, target: link, name: "AI結果の行", screen: "runs", pressed: ROW_PRESSED, reduced: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await checkSurface(tools, { surface: row, target: link, name: "AI結果の行", screen: "runs", pressed: ROW_PRESSED, reduced: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
}
