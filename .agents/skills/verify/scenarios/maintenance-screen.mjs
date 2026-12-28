export const feature = "auth";
export const screens = ["home", "login", "register"];

const MAINTENANCE_HEADING = "ただいまメンテナンス中です";
const API = "**/api/**";

function closedResponse() {
  return {
    status: 503,
    contentType: "application/json",
    headers: { "cache-control": "no-store", "retry-after": "300", "minori-maintenance": "closed" },
    body: JSON.stringify({ code: "MAINTENANCE", message: "ただいまメンテナンス中です。しばらくしてからもう一度お試しください。" }),
  };
}

function closeApi(page, calls) {
  return page.route(API, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/health") return route.fallback();
    calls.push(`${route.request().method()} ${pathname}`);
    return route.fulfill(closedResponse());
  });
}

async function showsMaintenance(page) {
  await page.getByRole("heading", { name: MAINTENANCE_HEADING }).waitFor();
  await page.getByRole("button", { name: "もう一度確認する" }).waitFor();
  await page.getByRole("link", { name: "サポートを開く" }).waitFor();
}

export default async function maintenanceScreen({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  await step("止める前のホーム（おかえりなさい。）", { screen: "home" });

  const calls = [];
  await closeApi(page, calls);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload();
    await showsMaintenance(page);
    await step(`API を止めた状態で幅${width}pxのホームを再読み込み → メンテナンスの画面`, { screen: "home", fullPage: false });
  }
  expect(calls.includes("GET /api/auth/get-session"), `ログイン状態の確認が止めた API に届いていない: ${calls.join(", ")}`);

  await page.getByRole("button", { name: "もう一度確認する" }).click();
  await showsMaintenance(page);
  await step("止めたまま「もう一度確認する」→ メンテナンスの画面のまま", { screen: "home", fullPage: false });

  await page.unroute(API);
  await page.getByRole("button", { name: "もう一度確認する" }).click();
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  expect(await page.getByRole("heading", { name: MAINTENANCE_HEADING }).count() === 0, "戻したあとにメンテナンスの画面が残っている");
  await step("API を戻して「もう一度確認する」→ ログインしたままホームへ戻る", { screen: "home", fullPage: false });

  await page.setViewportSize({ width: 320, height: 844 });
  await closeApi(page, calls);
  await page.goto("/login");
  await showsMaintenance(page);
  await step("止めた状態で /login を開く → メンテナンスの画面", { screen: "login", fullPage: false });
  await page.goto("/register");
  await showsMaintenance(page);
  expect(await page.getByLabel("メールアドレス").count() === 0, "止めているのに登録フォームが出ている");
  await step("止めた状態で /register を開く → 登録フォームの代わりにメンテナンスの画面", { screen: "register", fullPage: false });
  await page.unroute(API);
}
