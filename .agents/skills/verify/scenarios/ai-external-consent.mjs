export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "nurie", "illust", "youroku", "geki", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "settings", "legal"];

const COMPOSE_SCREENS = [
  ["mail", "/ai/mail", "返信の材料を入力"],
  ["seisaku", "/ai/seisaku", null],
  ["nurie", "/ai/nurie", null],
  ["illust", "/ai/illust", null],
  ["youroku", "/ai/youroku", null],
  ["geki", "/ai/geki", null],
  ["kotoba", "/ai/kotoba", null],
  ["otayori", "/ai/otayori", null],
  ["denwa", "/ai/denwa", null],
  ["hiyari", "/ai/hiyari", null],
  ["asobi", "/ai/asobi", null],
  ["hattatsu", "/ai/hattatsu", null],
  ["ehon", "/ai/ehon", null],
];
const EXPLANATION = "AIで結果をつくるため、入力した内容を外部のAI事業者（Google・Anthropic）へ送ります。送るのは結果づくりに必要な入力だけです。";
const POLICY_AI_PROVIDERS = ["Google LLC（Gemini API）", "Anthropic, PBC（Claude API）"];
const POLICY_AI_TERMS = "AI 事業者（Google と Anthropic）と契約するのは園です。運営者は、園が登録した API キーを使って、入力を園が契約した事業者に送ります。";
const DISCLAIMER = "AIの結果は下書きです。使う前に内容を確かめてください。医療の診断、法的な判断、緊急時の対応の代わりにはなりません。";

export default async function aiExternalConsent({ page, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, garden: "外部AI許可ひまわり園", role: "owner", externalAi: false });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const consentPanel = page.getByRole("region", { name: "外部のAI事業者へ送る許可" });
  const outgoing = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/ai-runs") && request.method() === "POST") outgoing.push(url.pathname);
  });

  for (const [screen, path] of COMPOSE_SCREENS) {
    await page.goto(path);
    await consentPanel.waitFor();
    expect(await consentPanel.getByText(EXPLANATION, { exact: true }).isVisible(), `${screen}：送り先を事業者名で示すはず`);
    expect(await page.getByText(DISCLAIMER, { exact: true }).isVisible(), `${screen}：免責を出すはず`);
    expect(await page.locator("form").count() === 0, `${screen}：許可の前は入力欄を出さないはず`);
    await step(`${screen} › 許可していない → 送り先（Google・Anthropic）と免責を示し、入力欄は出さない`, { screen });
  }
  expect(outgoing.length === 0, `許可の前に AI を実行していないはず: ${JSON.stringify(outgoing)}`);

  await page.goto("/ai/mail");
  await consentPanel.waitFor();
  const recorded = page.waitForResponse((response) => response.url().endsWith("/api/v1/consents") && response.request().method() === "POST");
  await consentPanel.getByRole("button", { name: "許可してAIを使う", exact: true }).click();
  expect((await recorded).status() === 201, "許可の記録が 201 を返すはず");
  await page.getByRole("heading", { name: COMPOSE_SCREENS[0][2], exact: true }).waitFor();
  expect(await page.getByText(DISCLAIMER, { exact: true }).isVisible(), "許可の後も免責を出すはず");
  await step("mail › ボタン「許可してAIを使う」→ 入力欄が出て、免責は残る", { screen: "mail" });

  for (const [screen, path] of COMPOSE_SCREENS.slice(1)) {
    await page.goto(path);
    await page.locator("form").first().waitFor();
    expect(await consentPanel.count() === 0, `${screen}：許可した後は許可の確認を出さないはず`);
    expect(await page.getByText(DISCLAIMER, { exact: true }).isVisible(), `${screen}：許可の後も免責を出すはず`);
    await step(`${screen} › 許可した後 → 入力欄と免責を出す`, { screen });
  }

  await page.goto("/settings");
  const settings = page.getByRole("region", { name: "外部のAI事業者へ送る許可" });
  await settings.getByText(/に許可$/u).waitFor();
  await settings.getByRole("button", { name: "許可を取り消す", exact: true }).click();
  const withdrawn = page.waitForResponse((response) => /\/api\/v1\/consents\/[^/]+\/withdraw$/u.test(response.url()));
  await settings.getByRole("button", { name: "許可を取り消す", exact: true }).click();
  expect((await withdrawn).status() === 200, "取り消しが 200 を返すはず");
  await settings.getByText("許可を取り消しました", { exact: true }).waitFor();
  expect(new URL(page.url()).pathname === "/settings", "取り消してもログアウトしないはず");
  await step("settings › ボタン「許可を取り消す」→ 取り消したことを示し、ログインは続く", { screen: "settings" });

  await page.goto("/ai/mail");
  await consentPanel.waitFor();
  await step("mail › 取り消した後 → もう一度許可を求める", { screen: "mail" });

  await page.goto("/legal/privacy");
  const providers = page.getByRole("region", { name: "外部の事業者に送る情報" });
  for (const provider of POLICY_AI_PROVIDERS) await providers.getByRole("rowheader", { name: provider, exact: true }).waitFor();
  await page.getByText(POLICY_AI_TERMS, { exact: false }).waitFor();
  await step("legal › プライバシーポリシーに外部のAI事業者（Google・Anthropic）へ送ることの説明がある", { screen: "legal" });
}
