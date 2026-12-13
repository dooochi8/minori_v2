export const feature = "auth";
export const screens = ["login", "register", "verify-email", "legal", "home", "mail", "settings"];

const SIGNED_OUT_SCREENS = Object.freeze([
  { screen: "login", path: "/login" },
  { screen: "register", path: "/register" },
  { screen: "verify-email", path: "/verify-email" },
  { screen: "legal", path: "/legal/terms" },
  { screen: "home", path: "/" },
  { screen: "mail", path: "/ai/mail" },
  { screen: "settings", path: "/settings" },
]);

function recordNoise(page) {
  const noise = [];
  page.on("console", (message) => { if (message.type() === "error") noise.push(`console: ${message.text()}`); });
  page.on("response", (response) => { if (response.status() >= 400) noise.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  return noise;
}

async function sessionStatus(page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/auth/get-session");
    const body = await response.json();
    return { httpStatus: response.status, status: body.status ?? null };
  });
}

export default async function authSignedOutQuiet({ page, step, login, logout, seed, expect }) {
  const noise = recordNoise(page);
  for (const target of SIGNED_OUT_SCREENS) {
    const before = noise.length;
    await page.goto(target.path);
    await page.waitForLoadState("networkidle");
    const added = noise.slice(before);
    expect(added.length === 0, `未ログインの ${target.path} でコンソールエラーまたは 4xx/5xx が出た: ${added.join(" / ")}`);
    await step(`未ログインで ${target.path} を開く → コンソールエラーと 4xx が 0 件`, { screen: target.screen, fullPage: false });
  }
  const signedOut = await sessionStatus(page);
  expect(signedOut.httpStatus === 200 && signedOut.status === "signed_out", `未ログインの get-session が 200 signed_out でない: ${JSON.stringify(signedOut)}`);

  const user = await seed({ verified: true, name: "静かな 検証" });
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();
  const signedIn = await sessionStatus(page);
  expect(signedIn.httpStatus === 200 && signedIn.status === "authenticated", `ログイン後の get-session が 200 authenticated でない: ${JSON.stringify(signedIn)}`);
  await step("ログインする → 「ログイン中」、get-session は authenticated", { screen: "login", fullPage: false });

  await logout();
  const afterLogout = noise.length;
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: "ログイン", exact: true }).first().waitFor();
  const added = noise.slice(afterLogout);
  expect(added.length === 0, `ログアウト後のホームでコンソールエラーまたは 4xx/5xx が出た: ${added.join(" / ")}`);
  await step("ログアウトしてホームを開く → ログイン前の表示、コンソールエラーと 4xx が 0 件", { screen: "home", fullPage: false });
}
