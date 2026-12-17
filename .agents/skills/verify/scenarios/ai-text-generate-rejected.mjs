export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku"];

const REJECTED_HEADING = "生成の依頼は受け付けられませんでした";

const screensUnderTest = [
  {
    screen: "geki", path: "/ai/geki", inputHeading: "劇の条件を入力", button: "劇脚本を生成",
    fill: async (page) => {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年少（3歳児）");
      await page.getByRole("textbox", { name: /^子どもの人数/u }).fill("6");
      await page.getByRole("combobox", { name: /^台本の長さ/u }).selectOption("5分程度");
      await page.getByRole("textbox", { name: /^物語のテーマ/u }).fill("みんなで大きなかぶを抜く");
    },
    kept: { label: /^物語のテーマ/u, value: "みんなで大きなかぶを抜く" },
  },
  {
    screen: "seisaku", path: "/ai/seisaku", inputHeading: "製作の材料を入力", button: "製作レシピを生成",
    fill: async (page) => {
      await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
      await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
      await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
    },
    kept: { label: /^素材/u, value: "落ち葉、画用紙、のり" },
  },
  {
    screen: "youroku", path: "/ai/youroku", inputHeading: "指導要録の材料を入力", button: "指導要録を生成",
    fill: async (page) => {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
      await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
      await page.getByRole("textbox", { name: /^前年度記録/u }).fill("去年は積み木を一人で積んで崩していた。");
    },
    kept: { label: /^今年のエピソード/u, value: "積み木で長い道を作り、隣の友達に通してよいと声をかけた。" },
  },
];

export default async function aiTextGenerateRejected({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "受付拒否つくし園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const attempts = { posts: [], reject: true };
  await page.route(/\/api\/v1\/(organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/u, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.posts.push(attempts.reject ? "rejected" : "accepted");
    if (!attempts.reject) return route.continue();
    return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "INVALID_FEATURE_INPUT", message: "検証用の受付拒否" }) });
  });

  const heading = page.getByRole("heading", { name: REJECTED_HEADING, exact: true });
  async function expectRejected(target, button) {
    await heading.waitFor({ timeout: 30_000 });
    const notice = page.getByRole("alert").filter({ has: heading });
    const text = await notice.textContent() ?? "";
    expect(text.includes("生成していません") && text.includes("もう一度生成") && !/実行結果を取得できませんでした|二重/u.test(text), `${target.screen}: 受付拒否は閲覧の失敗や受付不明と別の文言のはず: ${text}`);
    expect(await notice.evaluate((element) => element === document.activeElement), `${target.screen}: 受付拒否の通知へフォーカスが移るはず`);
    const box = await notice.boundingBox();
    const viewport = page.viewportSize();
    expect(box !== null && viewport !== null && box.y >= 0 && box.y + Math.min(box.height, 120) <= viewport.height, `${target.screen}: 受付拒否の通知は画面内に見えるはず: ${JSON.stringify({ box, viewport })}`);
    expect(await page.getByRole("textbox", { name: target.kept.label }).inputValue() === target.kept.value, `${target.screen}: 受付されなかったあとも入力は残るはず`);
    expect(await button.isEnabled(), `${target.screen}: 受付されなかったあとは、もう一度生成できるはず`);
  }

  for (const target of screensUnderTest) {
    attempts.posts = []; attempts.reject = true;
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    await target.fill(page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    const generate = page.getByRole("button", { name: target.button, exact: true });
    await generate.waitFor();
    await generate.click();
    await expectRejected(target, generate);
    expect(new URL(page.url()).searchParams.get("runId") === null, `${target.screen}: 受付されなかった生成は runId を持たないはず`);
    await step(`${target.screen} › 生成のPOSTが400 → 受付されなかった通知が画面内に出て、入力を保ったまま生成ボタンが押せる`, { screen: target.screen });

    attempts.reject = false;
    await generate.click();
    await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
    await heading.waitFor({ state: "detached", timeout: 30_000 });
    const runId = new URL(page.url()).searchParams.get("runId");
    await step(`${target.screen} › もう一度「${target.button}」→ 受付されて実行結果へ進む`, { screen: target.screen });

    const regenerate = page.getByRole("button", { name: target.button.replace(/生成$/u, "再生成"), exact: true });
    await regenerate.and(page.locator(":enabled")).waitFor({ timeout: 60_000 });
    attempts.reject = true;
    await regenerate.click();
    await expectRejected(target, regenerate);
    expect(new URL(page.url()).searchParams.get("runId") === runId, `${target.screen}: 再生成が受付されなかったときは前の結果のままのはず`);
    expect(attempts.posts.join(",") === "rejected,accepted,rejected", `${target.screen}: 生成のPOSTは各1回のはず: ${attempts.posts}`);
    await step(`${target.screen} › 再生成のPOSTが400 → 前の結果を保ったまま通知が出て、再生成ボタンが押せる`, { screen: target.screen });
  }
}
