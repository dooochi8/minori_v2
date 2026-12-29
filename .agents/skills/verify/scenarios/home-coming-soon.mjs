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
  const names = await page.locator(".ai-app-card h3").allTextContents();
  expect(new Set(names).size === names.length, `同じ名前の App が並んでいる: ${names.join("、")}`);

  const runRequests = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/ai-runs")) runRequests.push(request.url());
  });
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
    expect(await cards.count() === apps.length, `${theme} で準備中の App の数が変わった`);
    for (const { name } of apps) await page.getByRole("heading", { name, exact: true }).waitFor();
    await step(`${theme} のホームに、準備中の App（${apps.map(({ name }) => name).join("、")}）を並べる`, { screen: "home", fullPage: true });
  }

  for (const { id, name, links } of apps) {
    const button = page.locator(`.ai-app-card--${id}`).getByRole("button", { name: "準備中", exact: true });
    expect(await button.isDisabled(), `${name} の「準備中」を押せる`);
    expect(links === 0, `${name} のカードにリンクがある`);
    await button.click({ force: true });
    await button.focus();
    await page.keyboard.press("Enter");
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
