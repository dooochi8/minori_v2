import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["login", "home", "mail", "runs", "run", "nurie", "settings"];

const OWNED = "検証つばき園";
const JOINED = "検証かえで園";
const MAIL = {
  originalEmail: "園庭開放は中止です。振替日は未定です。",
  replyPoints: "了解した。振替日が決まってから案内する。",
  subject: "園庭開放の中止について",
};

export default async function platformMainFlow({ page, run, step, login, signedInHome, seed, joinGarden, note, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: OWNED, role: "owner" });
  const joined = await joinGarden(user, { garden: JOINED, role: "member" });

  const unexpected = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/api/") && response.status() >= 400) unexpected.push(`${response.request().method()} ${url.pathname} ${response.status()}`);
  });

  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await step("login › ボタン「ログイン」→ home", { screen: "home" });

  const gardenPanel = page.getByRole("region", { name: "所属する園" });
  const gardenSelect = gardenPanel.getByRole("combobox", { name: "利用する園を選択" });
  await gardenSelect.waitFor();
  expect(await gardenSelect.getByRole("option").count() === 2, "所属する2つの園を選べるはず");
  await gardenSelect.selectOption(joined.organizationId);
  await gardenPanel.locator(".garden-panel__selected").getByText(JOINED, { exact: true }).waitFor();
  await step("home › 「利用する園を選択」で2つ目の園", { screen: "home" });

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  expect(await gardenSelect.inputValue() === joined.organizationId, "画面を移っても選んだ園のままのはず");
  await page.getByLabel("受信したメール").fill(MAIL.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(MAIL.replyPoints);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  const mailAccepted = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  const mailAcceptance = await mailAccepted;
  expect(mailAcceptance.status() === 202, `メールの受付は202のはず: ${mailAcceptance.status()}`);
  const mailPath = new URL(mailAcceptance.url()).pathname;
  expect(mailPath === `/api/v1/organizations/${joined.organizationId}/ai-runs`, `選んだ園で実行するはず: ${mailPath}`);
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await step("mail › ボタン「返信文面を生成」→ 生成した返信文面", { screen: "mail" });

  await page.goto("/runs");
  const latest = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first();
  await latest.waitFor();
  await latest.click();
  await page.waitForURL((url) => url.pathname.startsWith("/runs/"));
  const result = page.getByRole("region", { name: "結果本文" });
  await result.waitFor({ timeout: 60_000 });
  const content = await result.textContent();
  expect(content.includes(MAIL.subject), `結果本文に生成した件名が入るはず: ${content}`);
  await step("runs › 最新の実行 → run の結果本文", { screen: "run" });

  await page.goto("/ai/nurie");
  await page.getByRole("heading", { name: "ぬりえの題材を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.nurie(page);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  const imageAccepted = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  await page.getByRole("button", { name: "ぬりえを生成", exact: true }).click();
  expect((await imageAccepted).status() === 202, "ぬりえの受付は202のはず");
  const image = page.getByRole("region", { name: /の生成結果$/u }).getByRole("img");
  await image.waitFor({ timeout: 60_000 });
  const size = await image.evaluate(async (element) => {
    if (!element.complete) await new Promise((resolve) => element.addEventListener("load", resolve, { once: true }));
    return { width: element.naturalWidth, height: element.naturalHeight };
  });
  expect(size.width === 1024 && size.height === 1024, `生成した画像を 1024×1024 で表示するはず: ${JSON.stringify(size)}`);
  await step("nurie › ボタン「ぬりえを生成」→ 生成した画像", { screen: "nurie" });

  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  await navigation.getByRole("link", { name: "設定" }).click();
  await page.getByRole("dialog", { name: "入力内容を破棄しますか？" }).getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/settings");
  const signedOut = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/sign-out");
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
  expect((await signedOut).status() === 200, "ログアウトの応答は200のはず");
  await page.goto("/");
  await page.getByText("ホームを利用するには、確認済みのメールアドレスでログインしてください。", { exact: true }).waitFor();
  expect(await page.getByRole("region", { name: "所属する園" }).count() === 0, "ログアウト後のホームに園を出さないはず");
  await step("settings › ボタン「この端末からログアウト」→ ログインしていない状態のホーム", { screen: "home" });

  note("契約外の応答", unexpected.length === 0 ? ["API の 4xx・5xx 応答は0件。"] : unexpected.map((entry) => `- \`${entry}\``));
  expect(unexpected.length === 0, `API が 4xx・5xx を返した: ${unexpected.join(", ")}`);
}
