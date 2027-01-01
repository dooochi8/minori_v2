import { watchApi } from "./support/api-requests.mjs";

export const feature = "settings-usage";
export const screens = ["settings", "usage", "login", "home"];

const GARDEN = "検証あおい園";
const CONSENT_LABEL = "利用規約とプライバシーポリシーに同意します";

export default async function usageConsentRequired({ page, context, step, login, signedInHome, seed, expireTermsConsent, expect }) {
  const changeAfterAnswers = await watchApi(context);
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "owner のログインに失敗した");
  await signedInHome();
  const usagePath = `/organizations/${owner.garden.organizationId}/usage`;
  const usageResponse = () => page.waitForResponse((response) => response.url().endsWith(usagePath));

  await page.goto("/settings");
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  const opened = usageResponse();
  await page.getByRole("link", { name: "利用状況を確認する" }).click();
  expect((await opened).status() === 200, "同意済みなら利用状況APIは200のはず");
  await page.getByRole("heading", { name: "この園では今月まだ AI App が使われていません", exact: true }).waitFor();
  await step("settings › リンク「利用状況を確認する」→ usage（同意済み）", { screen: "usage" });

  await changeAfterAnswers(expireTermsConsent, owner);
  const rejected = usageResponse();
  await page.getByRole("button", { name: "最新の記録を取得", exact: true }).click();
  expect((await rejected).status() === 403, "規約の版が上がった後の利用状況APIは403のはず");
  const refetched = await page.evaluate(async (path) => {
    const response = await fetch(`/api/v1${path}`, { credentials: "same-origin", cache: "no-store" });
    return { status: response.status, code: (await response.json()).code };
  }, usagePath);
  expect(refetched.status === 403 && refetched.code === "CONSENT_REQUIRED", `取り直した利用状況APIの拒否は CONSENT_REQUIRED のはず: ${JSON.stringify(refetched)}`);
  await page.getByRole("heading", { name: "利用規約とプライバシーポリシーへの同意", exact: true }).waitFor();
  expect(await page.getByText("権限がありません").count() === 0, "同意待ちを「権限がありません」と出してはいけない");
  await step("usage › 規約の版が上がった後にボタン「最新の記録を取得」→ 同意の画面（「権限がありません」を出さない）", { screen: "login" });

  await page.getByRole("checkbox", { name: CONSENT_LABEL }).check();
  const reopened = usageResponse();
  await page.getByRole("button", { name: "同意して続ける", exact: true }).click();
  expect((await reopened).status() === 200, "同意の後は利用状況APIが200のはず");
  await page.getByRole("heading", { name: "この園では今月まだ AI App が使われていません", exact: true }).waitFor();
  await step("ボタン「同意して続ける」→ 同じ利用状況の画面に戻って読み直す", { screen: "usage" });
}
