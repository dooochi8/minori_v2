export const feature = "home-shell";
export const screens = ["home", "image-prep", "settings"];

const EVERY_APP_INPUT_ONLY = "「入力のみ」のAppは入力画面を開けますが、まだ結果を生成できません。";

export default async function homeSignedIn({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  const status = await login(user);
  expect(status === 200, `ログインAPIは200を返すはず: ${status}`);
  await signedInHome();
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  if (user.garden) await page.getByText(user.garden.name).first().waitFor();
  await step("login › ボタン「ログイン」→ home へ自動で移り、園名を表示", { screen: "home" });

  const features = await page.evaluate(async () => (await fetch("/api/v1/features", { credentials: "same-origin" })).json());
  expect(Array.isArray(features) && features.length > 0, `機能一覧を取得できない: ${JSON.stringify(features)}`);
  const appCount = (await page.locator(".home-apps .section-count").textContent())?.trim();
  const cardCount = await page.locator(".ai-app-card").count();
  expect(appCount === `${cardCount}種類のApp`, `App の数は日本語で数える: ${appCount}（カード ${cardCount}）`);
  const withoutInput = new Set();
  for (const feature of features) {
    const card = page.locator(`.ai-app-card--${feature.id}`);
    if (await card.getByRole("button", { name: "準備中" }).count() > 0) withoutInput.add(feature.id);
  }
  const generatable = features.filter((feature) => feature.available && !withoutInput.has(feature.id));
  const pending = features.filter((feature) => !generatable.includes(feature));
  const expectedLabel = (feature) => !user.garden ? (withoutInput.has(feature.id) ? "準備中" : "園の確認が必要")
    : withoutInput.has(feature.id) ? "準備中" : feature.available ? "生成できます" : "入力のみ";
  for (const feature of features) {
    await page.locator(`.ai-app-card--${feature.id} .ai-app-card__status`).filter({ hasText: expectedLabel(feature) }).waitFor();
  }
  const notice = page.getByRole("region", { name: /おかえりなさい/u }).getByRole("status");
  const text = (await notice.innerText()).trim();
  expect(!/接続準備中/u.test(text), `固定の告知文が残っている: ${text}`);
  if (!user.garden) {
    expect(/所属する園/u.test(text), `園がないのに園の告知がない: ${text}`);
  } else if (pending.length === 0) {
    expect(text === "", `全Appが生成できるときは告知を出さない: ${text}`);
  } else {
    const inputOnly = pending.filter(({ id }) => !withoutInput.has(id));
    if (generatable.length === 0) expect(text.includes(EVERY_APP_INPUT_ONLY), `どのAppも生成できないときは、札の「入力のみ」で伝えるはず: ${text}`);
    else for (const feature of inputOnly) expect(text.includes(feature.name), `入力だけ開ける ${feature.name} が告知にない: ${text}`);
    expect(text.includes("準備中のAppは、まだ開けません。") === withoutInput.size > 0, `準備中の App が ${withoutInput.size} 個あるのに告知の文が合わない: ${text}`);
    for (const feature of pending.filter(({ id }) => withoutInput.has(id))) expect(!text.includes(feature.name), `準備中の ${feature.name} は告知に名前を並べない: ${text}`);
    for (const feature of generatable) expect(!text.includes(feature.name), `生成できる ${feature.name} が告知にある: ${text}`);
  }
  await step("home › AI Appの告知とカードを /api/v1/features と照合", { screen: "home", fullPage: false });

  const imagePrep = page.getByRole("region", { name: "画像の準備" });
  await imagePrep.getByText(/minori AI（準備中）で使う予定/u).waitFor();
  await imagePrep.getByRole("link", { name: "画像を準備する" }).click();
  await page.waitForURL((url) => url.pathname === "/image-prep");
  await page.getByRole("heading", { name: "画像を準備する", level: 1 }).waitFor();
  await step("home › 区画「画像の準備」のリンク「画像を準備する」→ image-prep › 見出し「画像を準備する」", { screen: "image-prep" });
  await page.getByRole("link", { name: "← ホームへ戻る" }).click();
  await page.waitForURL((url) => url.pathname === "/");

  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  await navigation.getByRole("link", { name: "設定" }).click();
  await page.waitForURL((url) => url.pathname === "/settings");
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  await step("ナビ「設定」→ settings を表示", { screen: "settings" });
}
