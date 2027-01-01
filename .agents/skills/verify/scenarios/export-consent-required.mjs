import { watchApi } from "./support/api-requests.mjs";

export const feature = "garden-admin";
export const screens = ["runs", "login"];

const GARDEN = "検証かえで園";
const CONSENT_LABEL = "利用規約とプライバシーポリシーに同意します";

export default async function exportConsentRequired({ page, context, step, login, signedInHome, seed, expireTermsConsent, expect }) {
  const changeAfterAnswers = await watchApi(context);
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();
  await page.goto("/runs");
  await page.getByRole("heading", { name: "AI結果", exact: true, level: 1 }).waitFor();
  const history = page.getByRole("region", { name: "自分の履歴を書き出す" });
  await history.waitFor();
  await page.getByRole("heading", { name: "表示中のAI結果はありません", exact: true }).waitFor();
  await step("runs › 同意済みで「自分の履歴を書き出す」の欄を開く", { screen: "runs" });

  await changeAfterAnswers(expireTermsConsent, owner);
  const exportPost = () => page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/exports" && response.request().method() === "POST");
  const rejected = exportPost();
  await history.getByRole("button", { name: "書き出す", exact: true }).click();
  expect((await rejected).status() === 403, "規約の版が上がった後の書き出しAPIは403のはず");
  const refetched = await page.evaluate(async (organizationId) => {
    const response = await fetch("/api/v1/exports", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ organization_id: organizationId, scope: "own_history", format: "markdown" }),
    });
    return { status: response.status, code: (await response.json()).code };
  }, owner.garden.organizationId);
  expect(refetched.status === 403 && refetched.code === "CONSENT_REQUIRED", `取り直した書き出しAPIの拒否は CONSENT_REQUIRED のはず: ${JSON.stringify(refetched)}`);
  await page.getByRole("heading", { name: "利用規約とプライバシーポリシーへの同意", exact: true }).waitFor();
  expect(await page.getByText("書き出せませんでした").count() === 0, "同意待ちを「書き出せませんでした」と出してはいけない");
  await step("runs › 規約の版が上がった後にボタン「書き出す」→ 同意の画面（「書き出せませんでした」を出さない）", { screen: "login" });

  await page.getByRole("checkbox", { name: CONSENT_LABEL }).check();
  await page.getByRole("button", { name: "同意して続ける", exact: true }).click();
  await page.getByRole("region", { name: "自分の履歴を書き出す" }).waitFor();
  const pending = page.waitForEvent("download");
  await page.getByRole("region", { name: "自分の履歴を書き出す" }).getByRole("button", { name: "書き出す", exact: true }).click();
  const file = await pending;
  expect(/^minori-history-\d{8}T\d{6}Z\.md$/u.test(file.suggestedFilename()), `同意の後は書き出せるはず: ${file.suggestedFilename()}`);
  await step("ボタン「同意して続ける」→ 同じ AI結果の画面に戻り、「書き出す」で保存できる", { screen: "runs" });
}
