export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku", "nurie", "illust"];

const TEXT_LABEL = "下書きを作っています";
const IMAGE_LABEL = "画像を作っています";

const SCREENS = [
  {
    screen: "geki", path: "/ai/geki", inputHeading: "劇の条件を入力", button: "劇脚本を生成", label: TEXT_LABEL,
    fill: async (page) => {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年少（3歳児）");
      await page.getByRole("textbox", { name: /^子どもの人数/u }).fill("6");
      await page.getByRole("combobox", { name: /^台本の長さ/u }).selectOption("5分程度");
      await page.getByRole("textbox", { name: /^物語のテーマ/u }).fill("みんなで大きなかぶを抜く");
    },
  },
  {
    screen: "seisaku", path: "/ai/seisaku", inputHeading: "製作の材料を入力", button: "製作レシピを生成", label: TEXT_LABEL,
    fill: async (page) => {
      await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
      await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
      await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
    },
  },
  {
    screen: "youroku", path: "/ai/youroku", inputHeading: "指導要録の材料を入力", button: "指導要録を生成", label: TEXT_LABEL,
    fill: async (page) => {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
      await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
      await page.getByRole("textbox", { name: /^前年度記録/u }).fill("去年は積み木を一人で積んで崩していた。");
    },
  },
  {
    screen: "nurie", path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", button: "ぬりえを生成", label: IMAGE_LABEL,
    fill: async (page) => {
      await page.getByRole("textbox", { name: /^テーマ/u }).fill("ぞう");
      await page.getByRole("combobox", { name: /^対象年齢/u }).selectOption("1〜2歳");
    },
  },
  {
    screen: "illust", path: "/ai/illust", inputHeading: "イラストの題材を入力", button: "イラストを生成", label: IMAGE_LABEL,
    fill: async (page) => {
      await page.getByRole("textbox", { name: /^内容/u }).fill("園庭の大きな木");
      await page.getByRole("textbox", { name: /^画風/u }).fill("やわらかい水彩");
    },
  },
];

export default async function generationProgress({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "生成中ひかり園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await page.emulateMedia({ reducedMotion: "no-preference" });

  for (const target of SCREENS) {
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    await target.fill(page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    const generate = page.getByRole("button", { name: target.button, exact: true });
    await generate.waitFor();

    let release = () => undefined;
    const held = new Promise((resolve) => { release = resolve; });
    const acceptance = /\/api\/v1\/organizations\/[^/]+\/ai-runs$/u;
    await page.route(acceptance, async (route) => {
      if (route.request().method() === "POST") await held;
      return route.continue();
    });
    const accepted = page.waitForResponse((response) => acceptance.test(new URL(response.url()).pathname) && response.request().method() === "POST");
    await generate.click();
    const progress = page.locator(".compose-layout__result[data-busy] > .generation-progress:first-child");
    await progress.getByText(target.label, { exact: true }).waitFor({ timeout: 5_000 });
    const sweep = await progress.locator(".generation-progress__label").evaluate((element) => getComputedStyle(element, "::after").animationName);
    const elapsed = progress.locator(".generation-progress__elapsed");
    await elapsed.getByText("1秒", { exact: true }).waitFor({ timeout: 3_000 });
    await step(`${target.screen} › ボタン「${target.button}」→ 結果の欄の先頭に「${target.label}」と経過秒`, { screen: target.screen });
    release();
    expect((await accepted).status() === 202, `${target.screen}: 生成の受付は202のはず`);
    await page.unroute(acceptance);
    expect(sweep === "motion-shimmer", `${target.screen}: 生成中の文字の上を光が流れるはず: ${sweep}`);
    await progress.waitFor({ state: "detached", timeout: 60_000 });
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await page.evaluate(() => {
    const label = document.createElement("span");
    label.className = "generation-progress__label";
    document.body.append(label);
    const content = getComputedStyle(label, "::after").content;
    label.remove();
    return content;
  });
  expect(still === "none", `視差効果を減らす設定では光を止めるはず: ${still}`);
}
