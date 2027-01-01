export const feature = "ai-compose";
export const screens = ["home", "mail", "seisaku", "nurie", "illust", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const ENTRIES = [
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える" },
  { screen: "seisaku", path: "/ai/seisaku", heading: "製作レシピを整える" },
  { screen: "nurie", path: "/ai/nurie", heading: "ぬりえを整える" },
  { screen: "illust", path: "/ai/illust", heading: "イラストを整える" },
  { screen: "youroku", path: "/ai/youroku", heading: "指導要録を整える" },
  { screen: "kotoba", path: "/ai/kotoba", heading: "言葉をモンテ流に変える" },
  { screen: "otayori", path: "/ai/otayori", heading: "お便りをつくる" },
  { screen: "denwa", path: "/ai/denwa", heading: "電話の台本をつくる" },
  { screen: "hiyari", path: "/ai/hiyari", heading: "ヒヤリハットの報告をつくる" },
  { screen: "asobi", path: "/ai/asobi", heading: "遊びの案をつくる" },
  { screen: "hattatsu", path: "/ai/hattatsu", heading: "関わり方を考える" },
  { screen: "ehon", path: "/ai/ehon", heading: "絵本を探す" },
];

export default async function aiComposeReturn({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const navigation = () => page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  for (const entry of ENTRIES) {
    await page.goto(entry.path);
    await page.getByRole("heading", { level: 1, name: entry.heading, exact: true }).waitFor();
    const nav = navigation();
    const currentCount = await nav.locator('[aria-current="page"]').count();
    expect(currentCount === 1, `${entry.screen}: ナビの選択中は1つのはず: ${currentCount}`);
    const homeCurrent = await nav.getByRole("link", { name: "ホーム", exact: true }).getAttribute("aria-current");
    expect(homeCurrent === "page", `${entry.screen}: ナビの選択中はホームのはず: ${homeCurrent}`);
    expect(await page.getByRole("link", { name: "← AI結果へ戻る", exact: true }).count() === 0, `${entry.screen}: AI結果へ戻るリンクが残っている`);
    await step(`${entry.screen} › ナビ「ホーム」が選択中、見出しの上に「← ホームへ戻る」`, { screen: entry.screen, fullPage: false });
    await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  }
  await step(`リンク「← ホームへ戻る」→ ${ENTRIES.length}画面とも home に戻る`, { screen: "home", fullPage: false });
}
