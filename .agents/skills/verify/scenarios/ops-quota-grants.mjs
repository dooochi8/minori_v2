export const feature = "ops-console";
export const screens = ["ops", "mail", "usage"];

const GARDEN = "検証かえで園";
const REASON = "行事の準備で利用が増えるため";

function jstDate(daysFromToday) {
  return new Date(Date.now() + 9 * 3_600_000 + daysFromToday * 86_400_000).toISOString().slice(0, 10);
}

async function mailCreditLimit(page) {
  const usageResponse = page.waitForResponse((response) => /\/organizations\/[^/]+\/usage$/u.test(new URL(response.url()).pathname));
  await page.goto("/usage");
  const usagePath = new URL((await usageResponse).url()).pathname;
  await page.getByRole("heading", { name: "利用者クレジット", exact: true }).waitFor();
  const usage = await page.evaluate(async (path) => (await fetch(path, { credentials: "same-origin", cache: "no-store" })).json(), usagePath);
  return usage.balances.find((balance) => balance.feature_id === "mail" && balance.unit !== "provider_cost_jpy_micros")?.limit_amount;
}

export default async function opsQuotaGrants({ page, context, run, step, login, signedInHome, seed, grantOperator, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await signedInHome();
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("運動会の持ち物を教えてください。");
  await page.getByLabel("返信で伝える要点").fill("水筒と帽子を持ってきてほしい。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  const baseLimit = await mailCreditLimit(page);
  expect(Number.isSafeInteger(baseLimit) && baseLimit > 0, `メール返信の利用枠が記録されているはず: ${baseLimit}`);
  await step("usage › 一時追加枠を付ける前のメール返信の利用枠", { screen: "usage" });

  await context.clearCookies();
  expect(await login(operator) === 200, "運営者のログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  await page.getByRole("heading", { name: "運営", exact: true, level: 1 }).waitFor();
  const row = page.getByRole("region", { name: "園" }).getByRole("row").filter({ hasText: owner.garden.organizationId });
  await row.getByText("一時追加枠はありません。").waitFor();
  await row.getByRole("button", { name: "一時追加枠を付ける" }).click();
  await row.getByRole("alert").filter({ hasText: "追加する回数は1〜1000" }).waitFor();
  await step("ops › 回数・期限・理由が空のまま「一時追加枠を付ける」を押すと、入力を求める", { screen: "ops" });

  await row.getByLabel("一時追加枠の AI App").selectOption({ label: "メール返信" });
  await row.getByLabel("職員1人あたり月に足す回数（1〜1000）").fill("20");
  await row.getByLabel("最後の日（この日の終わりまで）").fill(jstDate(7));
  await row.getByLabel("付ける理由（監査ログに残ります）").fill(REASON);
  await row.getByRole("button", { name: "一時追加枠を付ける" }).click();
  await row.getByRole("status").filter({ hasText: "メール返信に一時追加枠を付けました。" }).waitFor();
  await row.getByText("職員1人あたり月に20回追加").waitFor();
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await page.getByRole("region", { name: "監査ログ" }).getByRole("row")
    .filter({ hasText: "ops.organization_quota_grant.create" }).filter({ hasText: owner.garden.organizationId }).filter({ hasText: REASON })
    .filter({ hasText: "一時追加枠 20回" }).waitFor();
  await step("ops › メール返信に月20回の一時追加枠を付けると、園の行に出て、監査ログに理由・回数・期限つきで残る", { screen: "ops" });

  await context.clearCookies();
  expect(await login(owner) === 200, "owner の再ログインに失敗した");
  await signedInHome();
  const grantedLimit = await mailCreditLimit(page);
  expect(grantedLimit === baseLimit + 20, `利用枠に追加分が足されるはず: ${baseLimit} → ${grantedLimit}`);
  await page.locator(".usage-card").filter({ hasText: "メール返信" }).filter({ hasText: "あなた" }).first()
    .getByText((baseLimit + 20).toLocaleString("ja-JP"), { exact: true }).waitFor();
  await step("usage › 一時追加枠の分だけメール返信の利用枠が増える", { screen: "usage" });

  await context.clearCookies();
  expect(await login(operator) === 200, "運営者の再ログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  const again = page.getByRole("region", { name: "園" }).getByRole("row").filter({ hasText: owner.garden.organizationId });
  await again.getByRole("button", { name: /^メール返信の一時追加枠（.+まで）を取り消す$/u }).click();
  const confirmation = again.getByRole("group", { name: "一時追加枠の取り消しの確認" });
  await confirmation.getByRole("button", { name: "取り消しを確定する", exact: true }).click();
  await confirmation.getByRole("alert").filter({ hasText: "理由を入力してください" }).waitFor();
  await step("ops › 「取り消す」は確認を挟み、取り消す理由が空なら入力を求める", { screen: "ops" });
  await confirmation.getByLabel("取り消す理由（監査ログに残ります）").fill("行事が終わったため");
  await confirmation.getByRole("button", { name: "取り消しを確定する", exact: true }).click();
  await again.getByRole("status").filter({ hasText: "メール返信の一時追加枠を取り消しました。" }).waitFor();
  await again.getByText("一時追加枠はありません。").waitFor();
  await step("ops › 取り消しを確定すると一時追加枠が外れる", { screen: "ops" });

  await context.clearCookies();
  expect(await login(owner) === 200, "owner の再々ログインに失敗した");
  await signedInHome();
  expect(await mailCreditLimit(page) === baseLimit, "取り消すと元の利用枠に戻るはず");
  await step("usage › 取り消すと元の利用枠に戻る", { screen: "usage" });
}
