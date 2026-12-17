export const feature = "settings-usage";
export const screens = ["mail", "usage"];

const GARDEN = "検証くすのき園";
const COLLEAGUE_NAME = "検証 利用職員";

async function generateMail(page) {
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("遠足の雨天時の集合場所を教えてください。");
  await page.getByLabel("返信で伝える要点").fill("雨天時は園のホールに集合する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
}

export default async function usageStaffNames({ page, context, run, step, login, signedInHome, seed, addMember, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ name: "検証 利用状況の園長", verified: true, garden: GARDEN, role: "owner" });
  const colleague = await seed({ name: COLLEAGUE_NAME, verified: true });
  await addMember(colleague, owner.garden, "member");

  expect(await login(colleague) === 200, "職員のログインに失敗した");
  await signedInHome();
  await generateMail(page);
  await step("mail › 同じ園の職員が「返信文面を生成」→ 職員の利用が記録される", { screen: "mail" });

  await context.clearCookies();
  expect(await login(owner) === 200, "園長のログインに失敗した");
  await signedInHome();
  const usageResponse = page.waitForResponse((response) => /\/organizations\/[^/]+\/usage$/u.test(new URL(response.url()).pathname));
  await page.goto("/usage");
  const usagePath = new URL((await usageResponse).url()).pathname;
  const refetchedUsage = await page.evaluate(async (path) => (await fetch(path, { credentials: "same-origin", cache: "no-store" })).json(), usagePath);
  const colleagueIds = [...new Set(refetchedUsage.balances.map((balance) => balance.user_id).filter((id) => id !== null && id !== refetchedUsage.user_id))];
  expect(colleagueIds.length === 1, `職員1人分の利用の行があるはず: ${JSON.stringify(refetchedUsage.balances)}`);
  await page.getByRole("heading", { name: "利用者クレジット", exact: true }).waitFor();
  const scopes = await page.locator(".usage-scope").allTextContents();
  expect(scopes.includes(COLLEAGUE_NAME), `職員の行は園の管理と同じ名前で出すはず: ${JSON.stringify(scopes)}`);
  const text = await page.locator("main").textContent();
  expect(!text.includes(colleagueIds[0]) && !text.includes("ユーザーID"), `内部の利用者IDを出さないはず: ${text}`);
  await step("usage › ほかの職員の行に内部IDでなく職員の名前が出る", { screen: "usage", fullPage: true });
}
