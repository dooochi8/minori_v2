export const feature = "ai-compose";
export const screens = ["home", "mail", "seisaku", "nurie", "illust", "youroku"];

const ENTRIES = [
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える" },
  { screen: "seisaku", path: "/ai/seisaku", heading: "製作レシピを整える" },
  { screen: "nurie", path: "/ai/nurie", heading: "ぬりえを整える" },
  { screen: "illust", path: "/ai/illust", heading: "イラストを整える" },
  { screen: "youroku", path: "/ai/youroku", heading: "指導要録を整える" },
];

export default async function aiComposeReturn({ page, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const navigation = () => page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  for (const entry of ENTRIES) {
    await page.goto(entry.path);
    await page.getByRole("heading", { name: entry.heading, exact: true }).waitFor();
    const current = navigation().locator('[aria-current="page"]');
    expect(await current.count() === 1, `${entry.screen}: ナビの選択中は1つのはず: ${await current.count()}`);
    const currentLabel = (await current.innerText()).replace(/[⌂♧▤✦⚙]/gu, "").trim();
    expect(currentLabel === "ホーム", `${entry.screen}: ナビの選択中はホームのはず: ${currentLabel}`);
    expect(await page.getByRole("link", { name: "← AI結果へ戻る", exact: true }).count() === 0, `${entry.screen}: AI結果へ戻るリンクが残っている`);
    await step(`${entry.screen} › ナビ「ホーム」が選択中、見出しの上に「← ホームへ戻る」`, { screen: entry.screen, fullPage: false });
    await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  }
  await step("リンク「← ホームへ戻る」→ 5画面とも home に戻る", { screen: "home", fullPage: false });
}
