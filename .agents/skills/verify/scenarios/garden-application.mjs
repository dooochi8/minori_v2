export const feature = "garden-application";
export const screens = ["home", "garden-application", "ops"];

const GARDEN = "検証ひまわり保育園";

export default async function gardenApplication({ page, context, step, login, signedInHome, seed, grantOperator, expect }) {
  const applicant = await seed({ verified: true, name: "検証 申請者" });
  expect(await login(applicant) === 200, "申請者のログインに失敗した");
  await signedInHome();
  await page.goto("/");
  const entry = page.getByRole("link", { name: "自分の園を作るには、園の新設を申請できます" });
  await entry.waitFor();
  await step("home › 所属する園がないとき、園の新設申請への導線が出る", { screen: "home" });

  await entry.click();
  await page.getByRole("heading", { name: "園の新設申請", level: 1 }).waitFor();
  await page.getByRole("button", { name: "申請する", exact: true }).click();
  await page.getByText("園名を256文字以内で入力してください。", { exact: true }).waitFor();
  await page.getByLabel("園名", { exact: true }).fill(GARDEN);
  await page.getByLabel("都道府県", { exact: true }).selectOption("東京都");
  await page.getByLabel("あなたの役職", { exact: true }).fill("園長");
  await page.getByLabel("連絡先のメールアドレス", { exact: true }).fill(applicant.email);
  expect(await page.getByLabel("都道府県", { exact: true }).inputValue() === "東京都", "都道府県で東京都を選べていない");
  expect(await page.getByLabel("園名", { exact: true }).inputValue() === GARDEN, "園名の欄に入力した園名が入っていない");
  await step("garden-application › 園名・都道府県・役職・連絡先を入れる（空のまま送ると園名の案内が出る）", { screen: "garden-application" });

  await page.getByRole("button", { name: "申請する", exact: true }).click();
  const history = page.getByRole("region", { name: "これまでの申請" });
  await history.getByText("審査中", { exact: true }).waitFor();
  expect(await page.getByRole("button", { name: "申請する", exact: true }).count() === 0, "審査中は2件目の申請フォームを出さない");
  await step("garden-application › 申請すると「審査中」になり、2件目は申請できない", { screen: "garden-application" });

  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);
  await context.clearCookies();
  expect(await login(operator) === 200, "運営者のログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  const applications = page.getByRole("region", { name: "園の新設申請" });
  const row = applications.getByRole("row").filter({ hasText: applicant.email });
  await row.waitFor();
  await step("ops › 運営画面の「園の新設申請」に審査中の申請が出る", { screen: "ops" });

  await row.getByRole("button", { name: "承認して園を作る", exact: true }).click();
  await row.getByRole("button", { name: "承認を確定する", exact: true }).waitFor();
  await step("ops › 「承認して園を作る」で確認が出る", { screen: "ops" });

  await row.getByRole("button", { name: "承認を確定する", exact: true }).click();
  await row.getByRole("cell", { name: "承認済み", exact: true }).waitFor();
  await step("ops › 「承認を確定する」で承認済みになる", { screen: "ops" });

  await context.clearCookies();
  expect(await login(applicant) === 200, "申請者の再ログインに失敗した");
  await signedInHome();
  await page.goto("/garden-application");
  await page.getByRole("region", { name: "これまでの申請" }).getByText("承認済み", { exact: true }).first().waitFor();
  await page.goto("/");
  await page.getByText(GARDEN, { exact: true }).first().waitFor();
  await step("home › 承認後、申請者のホームに作られた園が出る", { screen: "home" });
}
