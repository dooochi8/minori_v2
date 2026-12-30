export const feature = "ops-console";
export const screens = ["ops"];

const PERSONAL = "検証用の個人情報 山田花子 090-1234-5678";
const WINDOW_ERROR = { source: "window_error", kind: "TypeError", screen: "ops" };
const REJECTION = { source: "unhandled_rejection", kind: "AbortError", screen: "ops" };

function reported(page) {
  return page.waitForRequest((request) => request.url().endsWith("/api/v1/client-errors") && request.method() === "POST");
}

async function countOf(page, group) {
  const overview = await page.evaluate(async () => (await fetch("/api/v1/ops/overview", { credentials: "same-origin", cache: "no-store" })).json());
  const row = overview.client_errors.find((item) => item.source === group.source && item.kind === group.kind && item.screen === group.screen);
  return row?.count ?? 0;
}

export default async function opsClientErrors({ page, context, step, login, signedInHome, seed, grantOperator, expect }) {
  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);
  await context.clearCookies();
  expect(await login(operator) === 200, "運営者のログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  const section = page.getByRole("region", { name: /^画面の予期しないエラー/u });
  await section.waitFor();
  const before = { window: await countOf(page, WINDOW_ERROR), rejection: await countOf(page, REJECTION) };
  await step("ops › 区域「画面の予期しないエラー」が見出し・説明つきで出る", { screen: "ops" });

  const windowError = reported(page);
  await page.evaluate((text) => { queueMicrotask(() => { throw new TypeError(text); }); }, PERSONAL);
  const windowRequest = await windowError;
  expect((await windowRequest.response())?.status() === 204, "画面のエラーの記録は 204 のはず");
  expect(windowRequest.postData() === JSON.stringify(WINDOW_ERROR), `送る本文は種類と画面名だけのはず: ${windowRequest.postData()}`);

  const rejection = reported(page);
  await page.evaluate((text) => { void Promise.reject(new DOMException(text, "AbortError")); }, PERSONAL);
  const rejectionRequest = await rejection;
  expect((await rejectionRequest.response())?.status() === 204, "未処理の失敗の記録は 204 のはず");
  expect(rejectionRequest.postData() === JSON.stringify(REJECTION), `送る本文は種類と画面名だけのはず: ${rejectionRequest.postData()}`);
  expect(![windowRequest, rejectionRequest].some((request) => request.postData().includes("山田")), "文面の個人情報を送らないはず");

  let repeated = 0;
  const countRepeats = (request) => { if (request.url().endsWith("/api/v1/client-errors")) repeated += 1; };
  page.on("request", countRepeats);
  await page.evaluate((text) => { window.dispatchEvent(new ErrorEvent("error", { error: new TypeError(text), message: text })); }, PERSONAL);
  await page.evaluate(() => fetch("/api/health").then((response) => response.status));
  page.off("request", countRepeats);
  expect(repeated === 0, `同じ画面で同じ種類を2回起こしても1回しか送らないはず（${repeated}回送った）`);

  expect(await countOf(page, WINDOW_ERROR) === before.window + 1, "window の error の件数が1増えるはず");
  expect(await countOf(page, REJECTION) === before.rejection + 1, "未処理の失敗の件数が1増えるはず");
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await section.getByRole("row", { name: new RegExp(`運営 ops 画面の処理 TypeError ${before.window + 1}件`, "u") }).waitFor();
  await section.getByRole("row", { name: new RegExp(`運営 ops 裏で動く処理 AbortError ${before.rejection + 1}件`, "u") }).waitFor();
  expect(await section.getByText(/山田/u).count() === 0, "運営画面に文面を出さないはず");
  await step("ops › 例外を2種類起こすと、「最新の情報を取得」で画面・起きた所・種類ごとに1件ずつ増え、文面は出ない", { screen: "ops" });
}
