import { lowestTextContrast } from "./support/surface-contrast.mjs";

export const feature = "home-shell";
export const screens = ["home", "mail"];

const AI_RUNS = "**/api/v1/organizations/*/ai-runs*";
const PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const THEMES = ["light", "dark"];
const WIDTHS = [{ width: 1280, height: 800 }, { width: 320, height: 640 }];
const TEXT_CONTRAST = 4.5;

function runs(body, now, { today, truncated = false }) {
  const base = { userId: body.userId, organizationId: body.organizationId, resultReference: null, summary: null, archived: false, pinned: false, featureId: "mail", title: null };
  const completed = (runId, updatedAt) => ({ ...base, runId, status: "succeeded", settlementStatus: "settled", updatedAt: new Date(updatedAt).toISOString(), resultAvailable: false });
  const items = Array.from({ length: today }, (_, index) => completed(`week-today-${String(index).padStart(2, "0")}`, now - index)).toSorted((a, b) => (a.updatedAt > b.updatedAt ? -1 : 1));
  if (truncated) return items;
  return [
    ...items,
    { ...base, runId: "week-failed", status: "failed", settlementStatus: "not_started", updatedAt: new Date(now - today).toISOString(), resultAvailable: false },
    completed("week-before", now - 8 * DAY_MS),
  ];
}

async function answerRuns(page, options) {
  await page.unroute(AI_RUNS);
  await page.route(AI_RUNS, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, items: runs(body, Date.now(), options), nextCursor: options.truncated ? "more" : null } });
  });
}

export default async function homeOverview({ page, step, login, signedInHome, seed, expect }) {
  const owner = await seed({ verified: true, garden: "検証ひだまり園", role: "owner", name: "検証 ひだまり" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();
  const week = page.getByRole("region", { name: "今週できたAI結果" });
  const quick = page.getByRole("region", { name: "すぐ使う" });

  await answerRuns(page, { today: 2 });
  await page.goto("/");
  await week.getByText("きょう +2").waitFor();
  const total = (await week.locator(".home-week__total").innerText()).replace(/\s/gu, "");
  expect(total === "2件", `完了した今週の2件だけを数え、失敗と先週の1件は数えないはず: ${total}`);
  const today = week.locator('li[aria-current="date"]');
  expect(await today.count() === 1 && (await today.locator(".sr-only").innerText()).endsWith("、2件"), "きょうの曜日の丸に件数が入る");
  expect(await week.locator('li[data-lit="true"]').count() === 1, "できた日だけ丸が灯る");

  for (const viewport of WIDTHS) {
    await page.setViewportSize(viewport);
    for (const theme of THEMES) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await week.waitFor();
      const lowest = await lowestTextContrast(page, ".home-week");
      expect(lowest.ratio >= TEXT_CONTRAST, `${viewport.width}px ${theme}: 「${lowest.text}」の後ろの最も近い画素とのコントラストが ${lowest.ratio.toFixed(2)}:1`);
      await step(`home › ${viewport.width}px ${theme} の今週のカード → 光とざらつきを含む画素で、文字のコントラストは最低 ${lowest.ratio.toFixed(2)}:1`, { screen: "home", fullPage: false });
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

  const links = quick.getByRole("link");
  expect(await links.count() === 4, `閉じているときは4つだけを操作できる: ${await links.count()}`);
  const toggle = quick.getByRole("button", { name: "もっと見る" });
  const closedHeight = (await quick.boundingBox()).height;
  await toggle.focus();
  await page.keyboard.press("Enter");
  const close = quick.getByRole("button", { name: "とじる", expanded: true });
  await close.waitFor();
  expect(await close.evaluate((button) => button === document.activeElement), "開いてもフォーカスは同じボタンに残る");
  expect(await links.count() === 8, `開くと8つになる: ${await links.count()}`);
  await page.waitForFunction((height) => document.querySelector(".home-quick").getBoundingClientRect().height > height + 44, closedHeight);
  await step("home › 320px の「もっと見る」→ App が2列、8つに広がり、下の段が下がる", { screen: "home", fullPage: false });
  await close.click();
  expect(await page.locator(".home-quick__more").evaluate((more) => more.inert), "閉じ始めた時から、残りの4つに触れない");
  await page.waitForFunction((height) => Math.abs(document.querySelector(".home-quick").getBoundingClientRect().height - height) < 1 && getComputedStyle(document.querySelector(".home-quick__more")).visibility === "hidden", closedHeight);
  expect(await links.count() === 4, "閉じると残りの4つは読み上げと Tab の対象から外れる");
  await quick.getByRole("link", { name: "メール返信", exact: true }).click();
  await page.getByRole("heading", { level: 1 }).filter({ hasText: "メール" }).waitFor();
  await step("home › 「すぐ使う」のメール返信 → mail", { screen: "mail", fullPage: false });

  await answerRuns(page, { today: PAGE_SIZE, truncated: true });
  await page.goto("/");
  await week.getByText(`きょう +${PAGE_SIZE}`).waitFor();
  const atLeast = (await week.locator(".home-week__total").innerText()).replace(/\s/gu, "");
  expect(atLeast === `${PAGE_SIZE}件以上`, `続きのページがある週は言い切らない: ${atLeast}`);
  await step("home › 履歴の続きが残る週 → 「20件以上」と出す", { screen: "home", fullPage: false });

  await page.unroute(AI_RUNS);
  await page.route(AI_RUNS, (route) => route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message: "x" } }));
  await page.reload();
  await week.getByText("いまは数えられません").waitFor();
  expect(!/[0-9]/u.test(await week.innerText()), "数えられないときは 0 件と出さない");
  await step("home › ai-runs 503 → 数を出さず「いまは数えられません」", { screen: "home", fullPage: false });
  await page.unroute(AI_RUNS);
}
