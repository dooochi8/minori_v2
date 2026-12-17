export const feature = "settings-usage";
export const screens = ["mail", "usage"];

export default async function usageRecorded({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = account(options.as);
  expect(owner.verified && owner.garden?.role === "owner", "seed-user --verified --garden <園名> --role owner で作った owner が必要");
  expect(await login(owner) === 200, "owner のログインに失敗した");
  await signedInHome();

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await step("mail › ボタン「返信文面を生成」→ 利用の記録ができる", { screen: "mail" });

  const usageResponse = page.waitForResponse((response) => /\/organizations\/[^/]+\/usage$/u.test(new URL(response.url()).pathname));
  await page.goto("/usage");
  const usagePath = new URL((await usageResponse).url()).pathname;
  const usage = await page.evaluate(async (path) => (await fetch(path, { credentials: "same-origin", cache: "no-store" })).json(), usagePath);
  const mailCost = usage.balances.find((balance) => balance.feature_id === "mail" && balance.unit === "provider_cost_jpy_micros");
  expect(mailCost?.consumed_amount >= 1 && usage.estimated_cost_jpy_micros < 1_000_000, `合成Providerの原価（1回1マイクロ円）が精算され、合計が1円未満のはず: ${JSON.stringify(usage)}`);
  await page.getByRole("heading", { name: "利用者クレジット", exact: true }).waitFor();
  const text = await page.locator("main").textContent();
  expect(await page.getByRole("heading", { name: "メール返信", exact: true }).count() === 2, `クレジットと原価の両方にホームと同じ「メール返信」を出すはず: ${text}`);
  expect(!/generation_credit|provider_cost_jpy_micros|単位:|メール作成/u.test(text), `内部名やホームと違う名前を出さないはず: ${text}`);
  const total = await page.locator(".usage-totals div").first().textContent();
  expect(total === "原価の合計（見込み）1 円未満", `1円未満の合計は「1 円未満」と出すはず: ${total}`);
  expect(!/\d\.\d+ ?円/u.test(text), `原価を小数で出さないはず: ${text}`);
  await step("usage › AI App の名前がホームと同じで、原価は「1 円未満」", { screen: "usage" });

  const cards = page.locator(".usage-card");
  const cardCount = await cards.count();
  expect(cardCount >= 2 && await page.locator(".usage-card .usage-ring").count() === cardCount, `各カードに残りの輪を1つずつ出すはず: ${cardCount}`);
  const labels = await page.locator(".usage-ring__label").allTextContents();
  expect(labels.every((label) => /^残り(?:\d{1,3}%|1%未満)$/u.test(label)), `輪の横に残りの割合を数字で出すはず: ${JSON.stringify(labels)}`);
  expect(await page.locator(".usage-ring__chart[aria-hidden='true']").count() === cardCount, "輪の図は読み上げに出さず、数字で伝えるはず");
  const strokes = await page.locator(".usage-ring__value").evaluateAll((rings) => rings.map((ring) => getComputedStyle(ring).stroke));
  expect(strokes.length > 0 && strokes.every((stroke) => stroke !== "none" && stroke !== "rgba(0, 0, 0, 0)"), `残りの弧に色が付くはず: ${JSON.stringify(strokes)}`);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const animations = await page.locator(".usage-ring__value").evaluateAll((rings) => rings.map((ring) => getComputedStyle(ring).animationName));
  expect(animations.every((name) => name === "none"), `視差効果を減らす設定では輪を動かさないはず: ${JSON.stringify(animations)}`);
  await page.emulateMedia({ reducedMotion: null, colorScheme: "dark" });
  const darkStrokes = await page.locator(".usage-ring__value").evaluateAll((rings) => rings.map((ring) => getComputedStyle(ring).stroke));
  expect(darkStrokes.every((stroke, index) => stroke !== strokes[index]), `ダークでは弧の色がダークのトークンに替わるはず: ${JSON.stringify([strokes, darkStrokes])}`);
  await step("usage › 各カードに残りの割合の輪と数字（ダーク）", { screen: "usage" });
  await page.emulateMedia({ colorScheme: null });
}
