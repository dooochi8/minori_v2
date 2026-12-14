export const feature = "ai-compose";
export const screens = ["nurie", "illust"];

const FEATURES_ROUTE = "**/api/v1/features";
const MINIMUM_FIELD_HEIGHT = 46;
const APPS = Object.freeze([
  { screen: "nurie", id: "nurie", path: "/ai/nurie", name: "ぬりえ", input: "ぬりえの題材を入力", field: /^テーマ/u },
  { screen: "illust", id: "illust", path: "/ai/illust", name: "イラスト", input: "イラストの題材を入力", field: /^内容/u },
]);
const VIEWPORTS = Object.freeze([
  { name: "320px", width: 320, height: 640 },
  { name: "1280px", width: 1280, height: 800 },
]);

function unpublished(id) {
  return async (route) => {
    const response = await route.fetch();
    const features = await response.json();
    await route.fulfill({ response, json: features.map((entry) => (entry.id === id ? { ...entry, available: false } : entry)) });
  };
}

const unreachable = (route) => route.fulfill({ status: 500, json: { error: { code: "INTERNAL", message: "verify" } } });

const CASES = Object.freeze([
  { name: "公開前", answer: (app) => unpublished(app.id), text: (app) => `${app.name}はまだ生成できません。` },
  { name: "取得失敗", answer: () => unreachable, text: () => "生成できるか確認できません。" },
]);

async function visibleBottom(page) {
  const navigation = page.getByRole("navigation", { name: "モバイルナビゲーション", exact: true });
  if (await navigation.count() === 1 && await navigation.isVisible()) return Math.round((await navigation.boundingBox()).y);
  return page.viewportSize().height;
}

async function gardenBlockHeight(page) {
  const garden = page.getByRole("region", { name: "所属する園", exact: true });
  if (await garden.count() !== 1) return 0;
  return garden.evaluate((element) => Math.round(element.getBoundingClientRect().height + parseFloat(getComputedStyle(element).marginTop)));
}

export default async function aiImagePendingNotice({ page, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const app of APPS) {
      for (const featureCase of CASES) {
        const label = `${app.screen}・${viewport.name}・${featureCase.name}`;
        await page.route(FEATURES_ROUTE, featureCase.answer(app));
        await page.goto(app.path);
        const input = page.getByRole("heading", { name: app.input, exact: true });
        await input.waitFor();
        const notice = page.getByRole("status").filter({ hasText: featureCase.text(app) });
        await notice.waitFor();
        await page.evaluate(() => document.fonts.ready);

        const noticeBox = await notice.boundingBox();
        const inputBox = await input.boundingBox();
        const bottom = await visibleBottom(page);
        expect(noticeBox.y + noticeBox.height <= inputBox.y, `${label}: 案内が入力欄の見出しより上にない（案内の下端 ${Math.round(noticeBox.y + noticeBox.height)}px、見出し ${Math.round(inputBox.y)}px）`);
        expect(noticeBox.y + noticeBox.height <= bottom, `${label}: 案内が最初の画面に入らない（下端 ${Math.round(noticeBox.y + noticeBox.height)}px、見える範囲 ${bottom}px）`);
        const fieldBox = await page.getByLabel(app.field).first().boundingBox();
        const fieldShown = Math.round(fieldBox.y + Math.min(fieldBox.height, MINIMUM_FIELD_HEIGHT)) - await gardenBlockHeight(page);
        expect(fieldShown <= bottom, `${label}: 最初の入力欄が最初の画面に入らない（園カードを除く ${fieldShown}px、見える範囲 ${bottom}px）`);

        const generate = page.getByRole("button", { name: `${app.name}を生成（準備中）`, exact: true });
        expect(await generate.isDisabled(), `${label}: 生成ボタンが押せてしまう`);
        await step(`${app.screen} › ${featureCase.name}：入力欄の上に「${featureCase.text(app)}」（案内 ${Math.round(noticeBox.y)}〜${Math.round(noticeBox.y + noticeBox.height)}px、入力見出し ${Math.round(inputBox.y)}px、最初の入力欄 ${fieldShown}px / ${bottom}px）`, { screen: app.screen, fullPage: false });

        if (featureCase.name === "取得失敗") {
          const retry = notice.getByRole("button", { name: "利用状態を再確認", exact: true });
          const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/v1/features"));
          await retry.click();
          await answered;
          await notice.getByText(featureCase.text(app)).waitFor();
          expect(await retry.evaluate((element) => element === document.activeElement), `${label}: 再確認のあとフォーカスがボタンから外れた`);
          await step(`${app.screen} › ボタン「利用状態を再確認」→ 同じ案内とボタンにフォーカスが残る`, { screen: app.screen, fullPage: false });
        }
        await page.unroute(FEATURES_ROUTE);
      }
    }
  }
}
