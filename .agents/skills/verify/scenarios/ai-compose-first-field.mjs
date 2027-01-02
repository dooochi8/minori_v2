export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "nurie", "illust", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "geki"];

const ENTRIES = [
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える", field: /^受信したメール/u, notice: "送信前に文面を確認してください" },
  { screen: "seisaku", path: "/ai/seisaku", heading: "製作レシピを整える", field: /^素材/u, notice: "AIの出力は下書きです" },
  { screen: "nurie", path: "/ai/nurie", heading: "ぬりえを整える", field: /^テーマ/u, notice: "AIの出力は下書きです" },
  { screen: "illust", path: "/ai/illust", heading: "イラストを整える", field: /^内容/u, notice: "AIの出力は下書きです" },
  { screen: "youroku", path: "/ai/youroku", heading: "指導要録を整える", field: /^学年/u, notice: "入力にない成長や診断は加えません" },
  { screen: "kotoba", path: "/ai/kotoba", heading: "言葉をモンテ流に変える", field: /^言いたくなった言葉や困っている状況/u, notice: "AIの出力は下書きです" },
  { screen: "otayori", path: "/ai/otayori", heading: "お便りをつくる", field: /^種類/u, notice: "AIの出力は下書きです" },
  { screen: "denwa", path: "/ai/denwa", heading: "電話の台本をつくる", field: /^電話の用件/u, notice: "AIの出力は下書きです" },
  { screen: "hiyari", path: "/ai/hiyari", heading: "ヒヤリハットの報告をつくる", field: /^起きた日時/u, notice: "AIの出力は下書きです" },
  { screen: "asobi", path: "/ai/asobi", heading: "遊びの案をつくる", field: /^年齢/u, notice: "AIの出力は下書きです" },
  { screen: "hattatsu", path: "/ai/hattatsu", heading: "関わり方を考える", field: /^年齢/u, notice: "AIの出力は下書きです" },
  { screen: "ehon", path: "/ai/ehon", heading: "絵本を探す", field: /^どんな絵本を探しているか/u, notice: "AIの出力は下書きです" },
  { screen: "geki", path: "/ai/geki", heading: "劇の台本をつくる", field: /^学年/u, notice: "AIの出力は下書きです" },
];

const MINIMUM_FIELD_HEIGHT = 46;
const SMALLEST = { width: 320, height: 640 };

async function gardenBlockHeight(page) {
  const garden = page.getByRole("region", { name: "所属する園", exact: true });
  if (await garden.count() !== 1) return 0;
  return garden.evaluate((element) => Math.round(element.getBoundingClientRect().height + parseFloat(getComputedStyle(element).marginTop)));
}

async function visibleBottom(page) {
  const navigation = page.getByRole("navigation", { name: "モバイルナビゲーション", exact: true });
  if (await navigation.count() === 1 && await navigation.isVisible()) return Math.round((await navigation.boundingBox()).y);
  return page.viewportSize().height;
}

export default async function aiComposeFirstField({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const given = page.viewportSize();
  const viewports = given.width === SMALLEST.width && given.height === SMALLEST.height ? [given] : [given, SMALLEST];
  const outside = [];
  const marks = [];
  const zoomed = [];
  const notices = [];
  for (const [entry, viewport] of ENTRIES.flatMap((target) => viewports.map((size) => [target, size]))) {
    await page.setViewportSize(viewport);
    await page.goto(entry.path);
    const heading = page.getByRole("heading", { level: 1, name: entry.heading, exact: true });
    await heading.waitFor();
    const field = page.getByLabel(entry.field).first();
    await field.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const garden = await gardenBlockHeight(page);
    const bottom = await visibleBottom(page);
    const fieldBox = await field.boundingBox();
    const fieldTop = Math.round(fieldBox.y);
    const fieldShown = fieldTop + Math.round(Math.min(fieldBox.height, MINIMUM_FIELD_HEIGHT)) - garden;
    const headingBox = await heading.boundingBox();
    if (fieldShown > bottom) outside.push(`${entry.screen}（${viewport.width}x${viewport.height}）: 園カード（${garden}px）を除くと、最初の入力欄の上から ${MINIMUM_FIELD_HEIGHT}px の下端が ${fieldShown}px で、見える範囲の下端 ${bottom}px を超える`);

    const mark = await page.locator(".compose-heading__mark").getAttribute("data-ai-app");
    if (mark !== entry.screen) marks.push(`${entry.screen}（${viewport.width}x${viewport.height}）: 見出しのアイコンが ${mark}`);
    const small = await page.locator("main :is(input:not([type=checkbox], [type=radio], [type=file], [type=hidden]), textarea, select):visible").evaluateAll((fields) => fields.filter((element) => parseFloat(getComputedStyle(element).fontSize) < 16).map((element) => `${element.tagName.toLowerCase()} ${getComputedStyle(element).fontSize}`));
    if (small.length > 0) zoomed.push(`${entry.screen}（${viewport.width}x${viewport.height}）: ${small.join("、")}`);

    const summary = page.getByText(entry.notice, { exact: true });
    if (await summary.count() !== 1) notices.push(`${entry.screen}: 注意書き「${entry.notice}」が1つでない`);
    else if (await summary.evaluate((element) => element.tagName !== "SUMMARY" || element.parentElement?.tagName !== "DETAILS" || element.parentElement.open)) notices.push(`${entry.screen}: 注意書きが閉じた折りたたみの要点になっていない`);
    await step(`${entry.screen}（${viewport.width}x${viewport.height}） › 見出し「${entry.heading}」の下端 ${Math.round(headingBox.y + headingBox.height)}px、最初の入力欄の上端 ${fieldTop}px、上から ${MINIMUM_FIELD_HEIGHT}px の下端（園カードを除く）${fieldShown}px（園カード ${garden}px、見える範囲の下端 ${bottom}px）`, { screen: entry.screen, fullPage: false });
  }

  await page.setViewportSize(given);
  await page.goto("/ai/mail");
  const summary = page.getByText("送信前に文面を確認してください", { exact: true });
  await summary.click();
  await page.getByText(/^メールは送信しません。/u).waitFor();
  expect(await summary.evaluate((element) => element.parentElement?.open === true), "mail: 注意書きの要点を押しても詳細が開かない");
  await step("mail › 注意書き「送信前に文面を確認してください」→ 詳細が開く", { screen: "mail", fullPage: false });

  expect(outside.length === 0, `最初の入力欄が最初の画面に入らない:\n${outside.join("\n")}`);
  expect(marks.length === 0, `見出しのアイコンが画面の App と違う:\n${marks.join("\n")}`);
  expect(zoomed.length === 0, `文字が 16px 未満の入力欄は、iOS で押すと画面が拡大する:\n${zoomed.join("\n")}`);
  expect(notices.length === 0, `注意書きの形が揃っていない:\n${notices.join("\n")}`);
}
