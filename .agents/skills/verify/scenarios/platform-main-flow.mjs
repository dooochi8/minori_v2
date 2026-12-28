import { collectApiProblems } from "./support/api-problems.mjs";
import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["login", "home", "mail", "runs", "run", "nurie", "settings"];

const OWNED = "検証つばき園";
const JOINED = "検証かえで園";
const SYNTHETIC_MAIL_SUBJECT = "園庭開放の中止について";
const IMAGE_TIMEOUT_MS = 60_000;

export default async function platformMainFlow({ page, run, step, login, signedInHome, seed, joinGarden, note, expect }) {
  expect(run.synthetic === true, "合成Providerの固定の出力を照合するので `launch --synthetic` の run が必要");
  const user = await seed({ verified: true, garden: OWNED, role: "owner" });
  const joined = await joinGarden(user, { garden: JOINED, role: "member" });
  const joinedRuns = `/api/v1/organizations/${joined.organizationId}/ai-runs`;
  const acceptance = () => page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  const expectAcceptedInJoined = async (accepted, label) => {
    const response = await accepted;
    const pathname = new URL(response.url()).pathname;
    expect(response.status() === 202, `${label}の受付は202のはず: ${response.status()}`);
    expect(pathname === joinedRuns, `${label}は選んだ園で実行するはず: ${pathname}`);
  };
  const confirmInput = async () => {
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  };
  const api = collectApiProblems(page);

  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await step("login › ボタン「ログイン」→ home", { screen: "home" });

  const gardenPanel = page.getByRole("region", { name: "所属する園" });
  const gardenSelect = gardenPanel.getByRole("combobox", { name: "利用する園を選択" });
  await gardenSelect.waitFor();
  expect(await gardenSelect.getByRole("option").count() === 2, "所属する2つの園を選べるはず");
  expect(await gardenSelect.inputValue() !== joined.organizationId, "選ぶ前は2つ目の園以外が選ばれているはず（選び直しを空振りさせない）");
  await gardenSelect.selectOption(joined.organizationId);
  await gardenPanel.locator(".garden-panel__selected").getByText(JOINED, { exact: true }).waitFor();
  await step("home › 「利用する園を選択」で2つ目の園", { screen: "home" });

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  expect(await gardenSelect.inputValue() === joined.organizationId, "画面を移っても選んだ園のままのはず");
  await COMPOSE_FILLS.mail(page);
  await confirmInput();
  const mailAccepted = acceptance();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await expectAcceptedInJoined(mailAccepted, "メール返信");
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
  expect(content.includes(SYNTHETIC_MAIL_SUBJECT), `結果本文に合成Providerの件名が入るはず: ${content}`);
  await step("runs › 最新の実行 → run の結果本文", { screen: "run" });

  await page.goto("/ai/nurie");
  await page.getByRole("heading", { name: "ぬりえの題材を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.nurie(page);
  await confirmInput();
  const imageAccepted = acceptance();
  await page.getByRole("button", { name: "ぬりえを生成", exact: true }).click();
  await expectAcceptedInJoined(imageAccepted, "ぬりえ");
  const image = page.getByRole("region", { name: /の生成結果$/u }).getByRole("img");
  await image.waitFor({ timeout: IMAGE_TIMEOUT_MS });
  const decoded = await image.elementHandle();
  await page.waitForFunction((element) => element.complete && element.naturalWidth > 0, decoded, { timeout: IMAGE_TIMEOUT_MS });
  const size = await decoded.evaluate((element) => ({ width: element.naturalWidth, height: element.naturalHeight }));
  expect(size.width === 1024 && size.height === 1024, `生成した画像を 1024×1024 で表示するはず: ${JSON.stringify(size)}`);
  await step("nurie › ボタン「ぬりえを生成」→ 生成した画像", { screen: "nurie" });

  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  await navigation.getByRole("link", { name: "設定" }).click();
  await page.getByRole("dialog", { name: "入力内容を破棄しますか？" }).getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/settings");
  const signedOut = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/sign-out");
  api.signingOut();
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
  expect((await signedOut).status() === 200, "ログアウトの応答は200のはず");
  await page.getByRole("status").filter({ hasText: "ログアウトしました。" }).waitFor();
  await step("settings › ボタン「この端末からログアウト」→ 「ログアウトしました。」", { screen: "settings" });

  await page.goto("/");
  await page.getByText("ホームを利用するには、確認済みのメールアドレスでログインしてください。", { exact: true }).waitFor();
  expect(await page.getByRole("region", { name: "所属する園" }).count() === 0, "ログアウト後のホームに園を出さないはず");
  await step("ログアウト後の home → ログインしていない状態", { screen: "home" });

  note("契約外の応答", api.problems.length === 0 ? ["API の 4xx・5xx 応答と、応答のない API の失敗は0件（ログアウトを押した後に返る 401 は、ログアウトと行き違った読み込みの正しい応答として数えない）。"] : api.problems.map((entry) => `- \`${entry}\``));
  note("ログアウトの後に返った 401", api.afterSignOut.length === 0 ? ["0件。"] : api.afterSignOut.map((entry) => `- \`${entry}\``));
  expect(api.problems.length === 0, `API が 4xx・5xx を返したか応答しなかった: ${api.problems.join(", ")}`);
}
