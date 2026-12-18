export const feature = "auth";
export const screens = ["login", "register", "verify-email", "legal", "support", "home", "mail", "settings"];

const SESSION_PATH = "/api/auth/get-session";

const SIGNED_OUT_SCREENS = Object.freeze([
  { screen: "login", path: "/login", checksSession: true },
  { screen: "register", path: "/register", checksSession: true },
  { screen: "verify-email", path: "/verify-email", checksSession: false },
  { screen: "legal", path: "/legal/terms", checksSession: false },
  { screen: "support", path: "/support", checksSession: false },
  { screen: "home", path: "/", checksSession: true },
  { screen: "mail", path: "/ai/mail", checksSession: true },
  { screen: "settings", path: "/settings", checksSession: true },
]);

function recordNoise(page) {
  const noise = [];
  page.on("console", (message) => { if (message.type() === "error") noise.push(`console: ${message.text()}`); });
  page.on("response", (response) => { if (response.status() >= 400) noise.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  return noise;
}

async function openAndReadSession(page, path, checksSession) {
  const session = checksSession ? page.waitForResponse((response) => new URL(response.url()).pathname === SESSION_PATH) : null;
  await page.goto(path);
  const response = await session;
  await page.waitForLoadState("networkidle");
  return response === null ? null : { pageHttpStatus: response.status(), refetched: await fetchSession(page) };
}

async function fetchSession(page) {
  return page.evaluate(async (sessionPath) => {
    const response = await fetch(sessionPath, { credentials: "same-origin", cache: "no-store" });
    return { httpStatus: response.status, status: (await response.json()).status ?? null };
  }, SESSION_PATH);
}

export default async function authSignedOutQuiet({ page, step, login, signedInHome, logout, seed, expect }) {
  const noise = recordNoise(page);
  const expectQuiet = (situation) => expect(noise.length === 0, `${situation}までにコンソールエラーまたは 400 以上の応答が出た: ${noise.join(" / ")}`);
  const expectSignedOut = (session, situation) => expect(session.httpStatus === 200 && session.status === "signed_out", `${situation}の get-session が 200 signed_out でない: ${JSON.stringify(session)}`);
  const expectOpenedSignedOut = (opened, situation) => {
    expect(opened.pageHttpStatus === 200, `${situation}で画面が受けた get-session が 200 でない: ${opened.pageHttpStatus}`);
    expectSignedOut(opened.refetched, `${situation}で取り直した`);
  };

  for (const target of SIGNED_OUT_SCREENS) {
    const session = await openAndReadSession(page, target.path, target.checksSession);
    if (session !== null) expectOpenedSignedOut(session, `未ログインの ${target.path} `);
    expectQuiet(`未ログインの ${target.path} `);
    await step(`未ログインで ${target.path} を開く → ${session === null ? "" : "get-session は 200 signed_out、"}コンソールエラーと 400 以上の応答が 0 件`, { screen: target.screen, fullPage: false });
  }

  const user = await seed({ verified: true, name: "静かな 検証" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  const signedIn = await fetchSession(page);
  expect(signedIn.httpStatus === 200 && signedIn.status === "authenticated", `ログイン後の get-session が 200 authenticated でない: ${JSON.stringify(signedIn)}`);
  await step("ログインする → home へ自動で移り、get-session は authenticated", { screen: "home", fullPage: false });

  await logout();
  expectOpenedSignedOut(await openAndReadSession(page, "/", true), "ログアウト後のホーム");
  await page.getByRole("link", { name: "ログイン", exact: true }).first().waitFor();
  expectQuiet("ログアウト後のホーム");
  await step("ログアウトしてホームを開く → get-session は 200 signed_out、最初から通してコンソールエラーと 400 以上の応答が 0 件", { screen: "home", fullPage: false });
}
