import { AI_KEY_GUIDE_LINKS, AI_KEY_PLACE_COPY, AI_KEY_SETTINGS_LINK } from "../../../../apps/client/dist/types/app/ai-keys/copy.js";
import { LOCAL_AI_KEYS } from "../../../../scripts/verify-app-ai-keys.mjs";
import { IOS_WEBVIEW_BRIDGE_SOURCE } from "../../../../scripts/verify-app-ios-bridge.mjs";

export const feature = "settings-usage";
export const screens = ["settings", "home"];

const { registrationNote, registerAgain } = AI_KEY_PLACE_COPY.app;
const PHONE = { width: 390, height: 844 };
const GUIDE_HREFS = Object.values(AI_KEY_GUIDE_LINKS).flat().map(({ href }) => href);

export default async function aiKeySettingsInApp({ page, run, step, login, signedInHome, seed, failAiKey, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証あおば園", role: "owner", name: "検証 園長" });
  await page.setViewportSize(PHONE);
  expect(await login(owner) === 200, "園長のログインに失敗した");
  await signedInHome();

  const card = page.getByRole("region", { name: "AIのAPIキー" });
  const row = (name) => card.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const status = (name, label) => row(name).getByText(label, { exact: true }).waitFor();
  const guideLinksShown = () => card.getByRole("link").evaluateAll((links, hrefs) => links.filter((link) => hrefs.includes(link.href)).length, GUIDE_HREFS);
  const buttons = (name) => row(name).getByRole("button").allTextContents();
  const openSettings = async () => {
    await page.goto("/settings#ai-keys");
    await card.getByRole("listitem").first().waitFor();
  };

  await openSettings();
  expect(await page.evaluate(() => window.Capacitor === undefined), "ブラウザのページに Capacitor がある");
  expect(await card.getByText(registrationNote, { exact: true }).count() === 0, "ブラウザに、アプリ用の案内が出ている");
  await row("Claude").getByRole("button", { name: "Claudeのキーを登録する", exact: true }).click();
  expect(await guideLinksShown() === AI_KEY_GUIDE_LINKS.anthropic.length, "ブラウザでは、登録の欄に事業者へのリンクがそろう");
  await step("settings › スマートフォンのブラウザでは、登録の欄と事業者へのリンクが出る", { screen: "settings" });
  await row("Claude").getByLabel("ClaudeのAPIキー", { exact: true }).fill(LOCAL_AI_KEYS.confirmed);
  await row("Claude").getByLabel("minoriのパスワード").fill(owner.password);
  await row("Claude").getByRole("button", { name: "確かめて登録する", exact: true }).click();
  await status("Claude", "使えます");

  await failAiKey(owner.garden, "anthropic", { kind: "billing_blocked", status: "usable" });
  await page.addInitScript(IOS_WEBVIEW_BRIDGE_SOURCE);
  await page.goto("/");
  expect(await page.evaluate(() => window.Capacitor.getPlatform()) === "ios", "iOS アプリの橋が入っていない");
  await page.getByRole("link", { name: AI_KEY_SETTINGS_LINK, exact: true }).click();
  await card.getByText(registrationNote, { exact: true }).waitFor();
  await status("Claude", "使えます");
  await status("Gemini", "未登録");
  await row("Claude").getByText("支払いか利用額の上限の理由で、AI事業者が生成を断りました。", { exact: false }).waitFor();
  expect((await buttons("Claude")).join() === "確かめ直す,削除する", `アプリの登録済みの行の操作: ${(await buttons("Claude")).join()}`);
  expect((await buttons("Gemini")).length === 0, `アプリの未登録の行の操作: ${(await buttons("Gemini")).join()}`);
  expect(await card.getByRole("textbox").count() === 0, "アプリに入力欄が出ている");
  expect(await card.getByRole("link").count() === 0, "アプリのキーの設定にリンクが出ている");
  await step("settings › アプリでは状態だけを見せ、登録と差し替えはブラウザで行うと案内する", { screen: "settings" });

  await row("Claude").getByRole("button", { name: "確かめ直す", exact: true }).click();
  await row("Claude").getByText("Claudeのキーを確かめました。", { exact: false }).waitFor();
  await row("Claude").getByRole("button", { name: "削除する", exact: true }).click();
  await row("Claude").getByText(registerAgain, { exact: false }).waitFor();
  await row("Claude").getByLabel("minoriのパスワード").fill(owner.password);
  await row("Claude").getByRole("button", { name: "キーを削除する", exact: true }).click();
  await status("Claude", "未登録");
  expect((await buttons("Claude")).length === 0, `アプリで削除した後の操作: ${(await buttons("Claude")).join()}`);
  await step("settings › アプリでも確かめ直しと削除はでき、削除した後に登録の操作は出ない", { screen: "settings" });
}
