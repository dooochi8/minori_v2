import { pressDisabled } from "./support/press.mjs";

export const feature = "home-shell";
export const screens = ["home", "not-found"];

export default async function homeComingSoon({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const cards = page.locator('.ai-app-card:has(.ai-app-card__status[data-readiness="coming_soon"])');
  await cards.first().waitFor();
  const apps = await cards.evaluateAll((elements) => elements.map((element) => ({
    id: element.dataset.aiApp,
    name: element.querySelector("h3").textContent,
    links: element.querySelectorAll("a[href]").length,
  })));
  const registered = await page.evaluate(async () => (await fetch("/api/v1/features", { credentials: "same-origin" })).json());
  expect(Array.isArray(registered) && registered.length > 0, `機能一覧を取得できない: ${JSON.stringify(registered)}`);
  const comingSoon = new Set(apps.map(({ id }) => id));
  for (const { id, name } of registered) {
    const links = await page.locator(`.ai-app-card--${id} a[href="/ai/${id}"]`).count();
    expect(links === (comingSoon.has(id) ? 0 : 1), `${name} のカードは「画面へのリンクが1つ」か「準備中」のどちらかのはず: リンク ${links}、準備中 ${comingSoon.has(id)}`);
  }
  const names = await page.locator(".ai-app-card h3").allTextContents();
  expect(names.length === registered.length, `登録した ${registered.length} 個の App に対してカードが ${names.length} 枚`);
  expect(new Set(names).size === names.length, `同じ名前の App が並んでいる: ${names.join("、")}`);

  const runRequests = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/ai-runs")) runRequests.push(request.url());
  });
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
    for (const { name } of apps) await page.getByRole("heading", { name, exact: true }).waitFor();
    await step(`${theme} のホームに、準備中の App（${apps.map(({ name }) => name).join("、")}）を並べる`, { screen: "home", fullPage: true });
  }

  for (const { id, name, links } of apps) {
    const button = page.locator(`.ai-app-card--${id}`).getByRole("button", { name: "準備中", exact: true });
    expect(links === 0, `${name} のカードにリンクがある`);
    await pressDisabled({ page, expect }, button, `${name} の「準備中」`);
    expect(new URL(page.url()).pathname === "/", `${name} を押すと ${page.url()} へ移った`);
  }
  expect(runRequests.length === 0, `準備中の App から実行を送った: ${runRequests.join("、")}`);
  await step("準備中の App のボタンをどれも押しても、ホームのままで実行を送らない", { screen: "home" });

  for (const { id, name } of apps) {
    await page.goto(`/ai/${id}`);
    await page.getByRole("heading", { name: `${name}は準備中です`, exact: true }).waitFor();
    expect(await page.title() === `${name}は準備中です | minori`, `タイトルが違う: ${await page.title()}`);
  }
  await step("準備中の App の URL を直接開いても、どれも準備中の案内だけを表示", { screen: "not-found" });
}
