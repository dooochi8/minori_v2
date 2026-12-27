export const feature = "auth";
export const screens = ["login", "register", "verify-email", "legal", "support", "home", "settings"];

const DARK_BACKGROUND = "#251F1C";
const LIGHT_BACKGROUND = "#FFF3E6";

const SIGNED_OUT_SCREENS = Object.freeze([
  { screen: "login", path: "/login" },
  { screen: "register", path: "/register" },
  { screen: "verify-email", path: "/verify-email" },
  { screen: "legal", path: "/legal/terms" },
  { screen: "support", path: "/support" },
]);

async function appliedTheme(page) {
  return page.evaluate(() => ({
    preference: document.documentElement.dataset.theme ?? null,
    background: getComputedStyle(document.documentElement).getPropertyValue("--app-bg").trim().toUpperCase(),
  }));
}

async function openAndRead(page, path) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  return appliedTheme(page);
}

async function chooseTheme(page, label, value) {
  await page.goto("/settings");
  await page.getByRole("radio", { name: new RegExp(`^${label}`, "u") }).check();
  await page.waitForFunction((value) => document.documentElement.dataset.theme === value, value);
  return appliedTheme(page);
}

export default async function themeSignedOut({ page, step, login, signedInHome, account, options, expect }) {
  await page.emulateMedia({ colorScheme: "dark" });
  for (const target of SIGNED_OUT_SCREENS) {
    const theme = await openAndRead(page, target.path);
    expect(theme.background === DARK_BACKGROUND, `OS ダーク・テーマ system で ${target.path} が暗い配色にならない: ${theme.background}（data-theme=${theme.preference}）`);
    await step(`OS ダーク・テーマ system で ${target.path} を開く → 暗い配色`, { screen: target.screen, fullPage: false });
  }

  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  const signedIn = await openAndRead(page, "/");
  expect(signedIn.background === DARK_BACKGROUND, `ログイン後のホームの配色がログイン前と違う: ${signedIn.background}`);
  await step("ログイン後にホームを開く → ログイン前と同じ暗い配色", { screen: "home", fullPage: false });

  const chosenLight = await chooseTheme(page, "ライト", "light");
  expect(chosenLight.background === LIGHT_BACKGROUND, `設定で「ライト」を選んでも設定画面が明るくならない: ${chosenLight.background}`);
  await step("設定で「ライト」を選ぶ → その場で明るい配色", { screen: "settings", fullPage: false });
  const fixedLight = await openAndRead(page, "/register");
  expect(fixedLight.background === LIGHT_BACKGROUND, `ライトを選んだのに OS ダークで /register が暗い: ${fixedLight.background}（data-theme=${fixedLight.preference}）`);
  await step("OS ダークのまま /register を開く → 明るい配色", { screen: "register", fullPage: false });

  await page.emulateMedia({ colorScheme: "light" });
  const chosenDark = await chooseTheme(page, "ダーク", "dark");
  expect(chosenDark.background === DARK_BACKGROUND, `設定で「ダーク」を選んでも設定画面が暗くならない: ${chosenDark.background}`);
  const fixedDark = await openAndRead(page, "/legal/privacy");
  expect(fixedDark.background === DARK_BACKGROUND, `ダークを選んだのに OS ライトで /legal/privacy が明るい: ${fixedDark.background}（data-theme=${fixedDark.preference}）`);
  await step("OS ライトで設定の「ダーク」を選び /legal/privacy を開く → 暗い配色", { screen: "legal", fullPage: false });

  await page.route("**/*", (route) => (route.request().resourceType() === "script" ? route.abort() : route.continue()));
  const beforeScripts = await openAndRead(page, "/login");
  await page.unroute("**/*");
  expect(beforeScripts.background === DARK_BACKGROUND, `アプリの JS が動く前の /login に保存したダークが当たらない: ${beforeScripts.background}（data-theme=${beforeScripts.preference}）`);
  await step("アプリの JS を止めて /login を開く → 描画の最初から保存したダークの配色", { screen: "login", fullPage: false });
}
