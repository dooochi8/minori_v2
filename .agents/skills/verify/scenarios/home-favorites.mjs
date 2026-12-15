export const feature = "home-shell";
export const screens = ["home"];

const HOME_APPS_ROUTE = "**/api/v1/user-preferences/home-apps";

const cardNames = (page) => page.locator(".home-apps .ai-app-card h3").allInnerTexts();

const saveSettled = (page) =>
  page.getByRole("button", { name: "劇脚本メーカーをお気に入り" }).and(page.locator('[aria-disabled="false"]')).waitFor();

export default async function homeFavorites({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  const status = await login(user);
  expect(status === 200, `ログインAPIは200を返すはず: ${status}`);
  await signedInHome();
  await page.goto("/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  const before = await cardNames(page);
  expect(before.length === 7, `カードが7枚あるはず: ${before.join("、")}`);
  await step("home › お気に入りなしのいつもの並び", { screen: "home", fullPage: false });

  await page.getByRole("button", { name: "劇脚本メーカーをお気に入り" }).click();
  await page.getByRole("button", { name: "劇脚本メーカーをお気に入り", pressed: true }).waitFor();
  await saveSettled(page);
  await page.getByRole("button", { name: "指導要録をお気に入り" }).click();
  await page.getByRole("button", { name: "劇脚本メーカーを後ろへ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  const added = await cardNames(page);
  expect(added[0] === "劇脚本メーカー" && added[1] === "指導要録", `お気に入りが追加順で先頭に来るはず: ${added.join("、")}`);
  const comingSoon = page.locator(".ai-app-card--geki");
  if (await comingSoon.getByRole("button", { name: "準備中" }).count() > 0) {
    expect(await comingSoon.getByRole("button", { name: "準備中" }).isDisabled(), "準備中のAppは押せないまま");
  }
  await step("home › ボタン「お気に入り」で劇脚本メーカー・指導要録を先頭へ", { screen: "home", fullPage: false });

  await page.getByRole("button", { name: "指導要録を前へ移動" }).focus();
  await page.keyboard.press("Enter");
  await saveSettled(page);
  await page.getByRole("button", { name: "指導要録を前へ移動" }).and(page.locator('[aria-disabled="true"]')).waitFor();
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  expect(focused === "指導要録を前へ移動", `並べ替えたあともフォーカスが同じボタンに残るはず: ${focused}`);
  const reordered = await cardNames(page);
  expect(reordered[0] === "指導要録" && reordered[1] === "劇脚本メーカー", `キーボードで並べ替えられるはず: ${reordered.join("、")}`);
  await step("home › キーボードで「指導要録を前へ移動」→ 指導要録が先頭", { screen: "home", fullPage: false });

  await page.route(HOME_APPS_ROUTE, (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 503, json: { code: "PREFERENCES_UNAVAILABLE", message: "x" } }) : route.fallback());
  await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).focus();
  await page.keyboard.press("Enter");
  await page.getByText("お気に入りを保存できませんでした。もう一度お試しください。").waitFor();
  const restored = await cardNames(page);
  expect(restored.slice(0, 2).join("、") === "指導要録、劇脚本メーカー", `保存に失敗したら元の並びに戻るはず: ${restored.join("、")}`);
  const focusedAfterFailure = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  expect(focusedAfterFailure === "劇脚本メーカーを前へ移動", `元に戻したあともフォーカスが同じボタンに残るはず: ${focusedAfterFailure}`);
  await step("home › 保存の失敗（PUT を 503 に差し替え）→ 元の並びに戻して知らせる", { screen: "home", fullPage: false });
  await page.unroute("**/api/v1/user-preferences/home-apps");

  await page.reload();
  await page.getByRole("button", { name: "指導要録をお気に入り", pressed: true }).waitFor();
  const reloaded = await cardNames(page);
  expect(reloaded.slice(0, 2).join("、") === "指導要録、劇脚本メーカー", `再読み込み後も並びが残るはず: ${reloaded.join("、")}`);
  await step("home › 再読み込み後も並びを保つ", { screen: "home", fullPage: false });

  const savedFavorites = () => page.evaluate(async () => (await fetch("/api/v1/user-preferences/home-apps", { credentials: "same-origin" })).json());
  const youroku = page.getByRole("button", { name: "指導要録をお気に入り" });
  const geki = page.getByRole("button", { name: "劇脚本メーカーをお気に入り" });
  await youroku.click();
  await youroku.and(page.locator('[aria-pressed="false"][aria-disabled="false"]')).waitFor();
  const heldSave = Promise.withResolvers();
  await page.route(HOME_APPS_ROUTE, async (route) => {
    if (route.request().method() === "PUT") await heldSave.promise;
    await route.fallback();
  });
  await geki.click();
  await geki.and(page.locator('[aria-pressed="false"][aria-disabled="true"]')).waitFor();
  const whileSaving = await savedFavorites();
  expect(JSON.stringify(whileSaving.favorite_app_ids) === JSON.stringify(["geki"]), `保存中は画面だけ先に外れ、保存値は1回目の解除のままのはず: ${JSON.stringify(whileSaving)}`);
  heldSave.resolve();
  await geki.and(page.locator('[aria-disabled="false"]')).waitFor();
  await page.unroute(HOME_APPS_ROUTE);
  expect(await geki.getAttribute("aria-pressed") === "false", `2回目の解除の保存が成功するはず: ${await page.getByRole("status").allInnerTexts()}`);
  const cleared = await cardNames(page);
  expect(cleared.join("、") === before.join("、"), `解除するといつもの並びに戻るはず: ${cleared.join("、")}`);
  const saved = await savedFavorites();
  expect(Array.isArray(saved.favorite_app_ids) && saved.favorite_app_ids.length === 0, `解除が保存されるはず: ${JSON.stringify(saved)}`);
  await step("home › お気に入りをすべて外す → いつもの並び", { screen: "home", fullPage: false });
}
