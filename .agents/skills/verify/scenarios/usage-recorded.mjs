export const feature = "settings-usage";
export const screens = ["mail", "usage"];

const GARDEN = "検証さくら園";

export default async function usageRecorded({ page, run, step, login, seed, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "owner のログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await step("mail › ボタン「返信文面を生成」→ 利用の記録ができる", { screen: "mail" });

  const usageResponse = page.waitForResponse((response) => response.url().endsWith(`/organizations/${owner.garden.organizationId}/usage`));
  await page.goto("/usage");
  const usagePath = new URL((await usageResponse).url()).pathname;
  const usage = await page.evaluate(async (path) => (await fetch(path, { credentials: "same-origin", cache: "no-store" })).json(), usagePath);
  const mailCost = usage.balances.find((balance) => balance.feature_id === "mail" && balance.unit === "provider_cost_jpy_micros");
  expect(usage.estimated_cost_jpy_micros === 1 && mailCost?.consumed_amount === 1 && mailCost.held_amount === 0, `合成Providerの原価1マイクロ円が精算済みのはず: ${JSON.stringify(usage)}`);
  await page.getByRole("heading", { name: "利用者クレジット", exact: true }).waitFor();
  const text = await page.locator("main").textContent();
  expect(await page.getByRole("heading", { name: "メール返信", exact: true }).count() === 2, `クレジットと原価の両方にホームと同じ「メール返信」を出すはず: ${text}`);
  expect(!/generation_credit|provider_cost_jpy_micros|単位:|メール作成/u.test(text), `内部名やホームと違う名前を出さないはず: ${text}`);
  const total = await page.locator(".usage-totals div").first().textContent();
  expect(total === "原価の合計（見込み）1 円未満", `合成Providerの1マイクロ円は「1 円未満」と出すはず: ${total}`);
  expect(!/\d\.\d+ ?円/u.test(text), `原価を小数で出さないはず: ${text}`);
  await step("usage › AI App の名前がホームと同じで、原価は「1 円未満」", { screen: "usage" });
}
