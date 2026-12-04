export const feature = "home-shell";
export const screens = ["home", "settings"];

export default async function homeSignedIn({ page, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  const status = await login(user);
  expect(status === 200, `ログインAPIは200を返すはず: ${status}`);
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await step("login › ボタン「ログイン」→ ログイン済みを表示", { screen: "login" });

  await page.getByRole("link", { name: "minori", exact: true }).first().click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  if (user.garden) await page.getByText(user.garden.name).first().waitFor();
  await step("リンク「minori」→ home を表示", { screen: "home" });

  const features = await page.evaluate(async () => (await fetch("/api/v1/features", { credentials: "same-origin" })).json());
  const generatable = features.filter((feature) => feature.available && feature.id !== "unlimited");
  const pending = features.filter((feature) => !generatable.includes(feature));
  for (const feature of generatable) {
    await page.locator(`.ai-app-card--${feature.id} .coming-soon`).filter({ hasText: user.garden ? "生成できます" : "入力画面あり" }).waitFor();
  }
  const notice = page.locator(".home-hero__note");
  if (user.garden && pending.length === 0) {
    expect(await notice.count() === 0, "全Appが生成できるときは告知を出さない");
  } else {
    await notice.waitFor();
    const text = await notice.innerText();
    expect(!/接続準備中/u.test(text), `固定の告知文が残っている: ${text}`);
    if (user.garden) {
      for (const feature of pending) expect(text.includes(feature.name), `生成できない ${feature.name} が告知にない: ${text}`);
      for (const feature of generatable) expect(!text.includes(feature.name), `生成できる ${feature.name} が告知にある: ${text}`);
    }
  }
  await step("home › AI Appの告知とカードを /api/v1/features と照合", { screen: "home", fullPage: false });

  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  await navigation.getByRole("link", { name: "設定" }).click();
  await page.waitForURL((url) => url.pathname === "/settings");
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  await step("ナビ「設定」→ settings を表示", { screen: "settings" });
}
