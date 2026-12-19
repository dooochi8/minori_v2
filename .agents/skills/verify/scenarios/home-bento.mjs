export const feature = "home-shell";
export const screens = ["home"];

const GARDEN = "検証ベントー園";
const SLIDE_MS = 250;
const WATCH_MS = 700;
const SETTLE_SLACK_MS = 150;
const MIN_SLIDE_FRAMES = 3;

const cardNames = (page) => page.locator(".home-apps .ai-app-card h3").allInnerTexts();
const leadName = (page) => page.locator(".ai-app-grid__cell--lead .ai-app-card h3").innerText();

async function settled(page) {
  await page.waitForFunction(() => [...document.querySelectorAll(".ai-app-grid__cell")].every((cell) => {
    const transform = getComputedStyle(cell).transform;
    return transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)";
  }));
}

async function trackCell(page, appId, act) {
  await settled(page);
  await page.evaluate(({ appId, watchMs }) => {
    const track = { frames: [], done: false };
    window.homeBentoTrack = track;
    let start = null;
    const sample = (now) => {
      const cell = document.querySelector(`.ai-app-grid__cell:has(> .ai-app-card--${appId})`);
      if (start === null) start = now;
      if (cell) {
        const transform = getComputedStyle(cell).transform;
        const moved = transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)";
        track.frames.push({ t: Math.round(now - start), moved, transform });
      }
      if (now - start >= watchMs) track.done = true;
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, { appId, watchMs: WATCH_MS });
  await act();
  await page.waitForFunction(() => window.homeBentoTrack.done);
  return page.evaluate(() => window.homeBentoTrack.frames);
}

function slideProblems(frames, { reduced }) {
  const moving = frames.filter((frame) => frame.moved);
  if (reduced) return moving.length === 0 ? [] : [`reduced-motion なのにカードの位置が動いた: ${JSON.stringify(moving[0])}`];
  const problems = [];
  if (moving.length < MIN_SLIDE_FRAMES) problems.push(`カードが新しい位置へ滑らない（動いたフレーム ${moving.length}）`);
  const last = moving.at(-1);
  if (last && last.t - moving[0].t > SLIDE_MS + SETTLE_SLACK_MS) problems.push(`滑る動きが ${SLIDE_MS}ms で終わらない: ${moving[0].t}ms〜${last.t}ms`);
  if (frames.at(-1)?.moved) problems.push(`最後のフレームでも止まっていない: ${frames.at(-1).transform}`);
  return problems;
}

export default async function homeBento({ page, step, login, logout, signedInHome, seed, expect }) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 ベントー" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();
  await page.goto("/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  await page.getByRole("button", { name: "指導要録をお気に入り" }).and(page.locator('[aria-disabled="false"]')).waitFor();

  const initial = await cardNames(page);
  expect(await leadName(page) === initial[0], `お気に入りがないときは、いつもの並びの先頭が大きいカード: ${await leadName(page)}`);
  const recent = page.getByRole("region", { name: "最近のAI結果" });
  await recent.getByText("まだAI結果がありません").waitFor();
  expect(await recent.getByRole("link", { name: "AI結果をすべて見る" }).getAttribute("href") === "/runs", "「すべて見る」は /runs へ");
  await step("home › 先頭の App を大きいカードにし、最近のAI結果（まだない）と画像の準備を横に置く", { screen: "home", fullPage: true });

  const coming = page.locator('.ai-app-card[data-available="false"]');
  expect(await coming.count() > 0, "準備中の App のカードに data-available=false が付くはず");
  expect(await coming.first().getByRole("button", { name: "準備中" }).isDisabled(), "準備中のボタンは押せない");
  const surfaces = await page.evaluate(() => {
    const background = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    return { coming: background('.ai-app-card[data-available="false"]'), open: background('.ai-app-grid__cell:not(.ai-app-grid__cell--lead) .ai-app-card[data-available="true"]') };
  });
  expect(surfaces.coming !== surfaces.open, `準備中のカードは開けるカードと違う面で見分けられるはず: ${JSON.stringify(surfaces)}`);

  const toYouroku = await trackCell(page, "youroku", async () => {
    await page.getByRole("button", { name: "指導要録をお気に入り" }).click();
    await page.getByRole("button", { name: "指導要録をお気に入り", pressed: true }).waitFor();
  });
  expect(await leadName(page) === "指導要録", `お気に入りの1位が大きいカードになるはず: ${await leadName(page)}`);
  const slide = slideProblems(toYouroku, { reduced: false });
  expect(slide.length === 0, `home › お気に入りで先頭へ: ${slide.join(" / ")}`);
  await step(`home › 「指導要録をお気に入り」→ 指導要録が大きいカードへ ${SLIDE_MS}ms で滑る（動いたフレーム ${toYouroku.filter((frame) => frame.moved).length}）`, { screen: "home", fullPage: false });

  await page.getByRole("button", { name: "劇脚本メーカーをお気に入り" }).click();
  await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  const toGeki = await trackCell(page, "geki", async () => {
    await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).click();
    await page.getByRole("button", { name: "指導要録を前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  });
  expect(await leadName(page) === "劇脚本メーカー", `並べ替えた1位が大きいカードになるはず: ${await leadName(page)}`);
  const swap = slideProblems(toGeki, { reduced: false });
  expect(swap.length === 0, `home › 前へ移動: ${swap.join(" / ")}`);
  await step("home › 「劇脚本メーカーを前へ移動」→ 劇脚本メーカーが大きいカード", { screen: "home", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await trackCell(page, "youroku", async () => {
    await page.getByRole("button", { name: "指導要録を前へ移動" }).click();
    await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  });
  expect(await leadName(page) === "指導要録", `reduced-motion でも1位が大きいカード: ${await leadName(page)}`);
  const still = slideProblems(reduced, { reduced: true });
  expect(still.length === 0, `home › reduced-motion: ${still.join(" / ")}`);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.route("**/api/v1/user-preferences/home-apps", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 503, json: { code: "PREFERENCES_UNAVAILABLE", message: "x" } }) : route.fallback());
  await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).click();
  const saveFailed = page.locator('.home-favorites__status[data-tone="error"]');
  await saveFailed.getByText("お気に入りを保存できませんでした。もう一度お試しください。").waitFor();
  expect(await leadName(page) === "指導要録", "保存に失敗したら大きいカードも元に戻る");
  await step("home › お気に入りの保存の失敗（PUT 503）→ 赤い面で知らせ、大きいカードは元のまま", { screen: "home", fullPage: false });
  await page.unroute("**/api/v1/user-preferences/home-apps");

  await page.route("**/api/v1/features", (route) => route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message: "x" } }));
  await page.route("**/api/v1/organizations/*/ai-runs*", (route) => route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message: "x" } }));
  await page.reload();
  const failedNotice = page.locator('.home-hero__note[data-tone="error"]');
  await failedNotice.getByRole("button", { name: "もう一度確認する" }).waitFor();
  await recent.getByRole("alert").getByText("AI結果を取得できません").waitFor();
  await step("home › 状態の確認失敗（features 503）と最近のAI結果の取得失敗（ai-runs 503）", { screen: "home", fullPage: true });
  await page.unroute("**/api/v1/organizations/*/ai-runs*");
  await recent.getByRole("button", { name: "もう一度取得する" }).click();
  await recent.getByText("まだAI結果がありません").waitFor();
  await page.unroute("**/api/v1/features");

  await logout();
  const gardenless = await seed({ verified: true, name: "検証 園なし" });
  expect(await login(gardenless) === 200, "園のない利用者のログインに失敗した");
  await signedInHome();
  await page.goto("/");
  await page.getByText("現在所属している園はありません。招待を確認してください。").waitFor();
  expect(await recent.count() === 0, "園がないときは最近のAI結果を出さない");
  await step("home › 園なし → 所属する園の案内と告知を新しい面で出す", { screen: "home", fullPage: true });
}
