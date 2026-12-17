export const feature = "ops-console";
export const screens = ["ops", "home", "mail"];

const GARDEN = "検証すずらん園";
const REASON = "検証のため一時停止";

function mailCard(page) {
  return page.locator(".ai-app-card--mail");
}

export default async function opsFeatureSuspensions({ page, context, step, login, signedInHome, seed, grantOperator, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);

  expect(await login(operator) === 200, "運営者のログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  await page.getByRole("heading", { name: "運営", exact: true, level: 1 }).waitFor();
  const row = page.getByRole("region", { name: "園" }).getByRole("row").filter({ hasText: owner.garden.organizationId });
  await row.getByText("止めている AI App はありません。").waitFor();
  await row.getByRole("button", { name: "この園で止める" }).click();
  await row.getByRole("alert").filter({ hasText: "理由を入力してください（500文字以内）。" }).waitFor();
  await step("ops › 理由が空のまま「この園で止める」を押すと、理由の入力を求める", { screen: "ops" });

  await row.getByLabel("AI App", { exact: true }).selectOption({ label: "メール返信" });
  await row.getByLabel("理由（監査ログに残ります）", { exact: true }).fill(REASON);
  await row.getByRole("button", { name: "この園で止める" }).click();
  await row.getByRole("status").filter({ hasText: "メール返信を止めました。" }).waitFor();
  await row.getByText(REASON).waitFor();
  await row.getByRole("button", { name: "使えるように戻す" }).waitFor();
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await page.getByRole("region", { name: "監査ログ" }).getByRole("row")
    .filter({ hasText: "ops.organization_feature.suspend" }).filter({ hasText: owner.garden.organizationId }).waitFor();
  await step("ops › AI App「メール返信」を理由つきで止めると、園の行に停止中と理由が出て、監査ログに残る", { screen: "ops" });

  await context.clearCookies();
  expect(await login(owner) === 200, "owner のログインに失敗した");
  await signedInHome();
  await mailCard(page).locator(".ai-app-card__status").filter({ hasText: "一時停止中" }).waitFor();
  await mailCard(page).getByRole("button", { name: "一時停止中" }).waitFor();
  expect(await mailCard(page).getByRole("link", { name: "入力画面を開く" }).count() === 0, "止めた App の入力画面へのリンクを出さない");
  await page.getByText("メール返信は、この園では一時的に止めています。").waitFor();
  await step("home › 止めた「メール返信」は札もボタンも「一時停止中」で、入力画面へのリンクを出さない", { screen: "home", fullPage: false });

  await page.goto("/ai/mail");
  const generate = page.getByRole("button", { name: "返信文面を生成（一時停止中）" });
  await generate.waitFor();
  expect(await generate.isDisabled(), "止めた App の作成画面は生成ボタンを押せないはず");
  await page.getByText("この園では、このAI Appを一時的に止めています。", { exact: false }).first().waitFor();
  await step("mail › URL で開いても、止めた「メール返信」は生成ボタン「（一時停止中）」を押せず、止めていると出る", { screen: "mail" });

  await context.clearCookies();
  expect(await login(operator) === 200, "運営者の再ログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  const again = page.getByRole("region", { name: "園" }).getByRole("row").filter({ hasText: owner.garden.organizationId });
  await again.getByLabel("AI App", { exact: true }).selectOption({ label: "メール返信" });
  await again.getByLabel("理由（監査ログに残ります）", { exact: true }).fill("検証が終わったため再開");
  await again.getByRole("button", { name: "使えるように戻す" }).click();
  await again.getByRole("status").filter({ hasText: "メール返信を使えるように戻しました。" }).waitFor();
  await again.getByText("止めている AI App はありません。").waitFor();
  await step("ops › 「使えるように戻す」で停止を解く", { screen: "ops" });

  await context.clearCookies();
  expect(await login(owner) === 200, "owner の再ログインに失敗した");
  await signedInHome();
  await mailCard(page).getByRole("link", { name: "入力画面を開く" }).waitFor();
  expect(await mailCard(page).locator(".ai-app-card__status").filter({ hasText: "一時停止中" }).count() === 0, "戻した App は一時停止中でない");
  await step("home › 戻した「メール返信」は再び入力画面を開ける", { screen: "home", fullPage: false });
}
