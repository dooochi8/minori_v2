export const feature = "home-shell";
export const screens = ["home", "mail"];

const GARDEN = "検証ひとつ園";
const ALL_PENDING_NOTICE_TITLE = "AI Appの生成は準備中です";
const PENDING_NOTICE_TITLE = /^(生成の準備中のAppがあります|AI Appの生成は準備中です)$/u;
const EVERY_APP_INPUT_ONLY = "「入力のみ」のAppは入力画面を開けますが、まだ結果を生成できません。";
const COMING_SOON_NOTICE = "準備中のAppは、まだ開けません。";
const FONT_MARGIN_PX = 16;
const FEATURES_ROUTE = "**/api/v1/features";
const FEATURE_CASES = Object.freeze([
  { name: "応答のまま", allUnavailable: false },
  { name: "全Appを生成不可にした応答", allUnavailable: true },
]);
const VIEWPORTS = Object.freeze([
  { name: "320px", width: 320, height: 640 },
  { name: "1280px", width: 1280, height: 800 },
]);

async function expectCompactGarden(page, expect, label) {
  const gardenPanel = page.getByRole("region", { name: "所属する園" });
  await gardenPanel.getByText(GARDEN, { exact: true }).waitFor();
  expect(await gardenPanel.getByRole("combobox").count() === 0, `${label}: 園が1つなら切替の操作を出さないはず`);
  expect(await gardenPanel.getByRole("heading").count() === 0, `${label}: 園が1つなら園の見出しを出さないはず`);
  const line = await gardenPanel.locator(".garden-panel__line").evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
  }));
  expect(line.height < line.lineHeight * 2, `${label}: 園の表示が1行に収まらない（高さ ${Math.round(line.height)}px / 行の高さ ${Math.round(line.lineHeight)}px）`);
}

async function expectNoticeNamesPendingApps(page, expect, label) {
  const notice = page.locator(".home-notice__body");
  expect(await notice.isVisible(), `${label}: 告知が見えない`);
  const noticeText = await notice.innerText();
  const cards = await page.locator(".ai-app-card").evaluateAll((elements) => elements.map((card) => ({
    name: card.querySelector("h3")?.textContent ?? "",
    readiness: card.querySelector(".ai-app-card__status")?.getAttribute("data-readiness") ?? "",
    label: card.querySelector(".ai-app-card__status")?.textContent ?? "",
  })));
  const inputOnly = cards.filter((card) => card.readiness === "input_only");
  const comingSoon = cards.filter((card) => card.readiness === "coming_soon");
  expect(inputOnly.length + comingSoon.length > 0, `${label}: 準備中か入力のみのAppがない（告知ありの条件を作れていない）`);
  if (inputOnly.length + comingSoon.length === cards.length) expect(noticeText.includes(EVERY_APP_INPUT_ONLY) && inputOnly.every((card) => !noticeText.includes(card.name)), `${label}: どのAppも生成できないときは、名前を並べずに札の「入力のみ」で伝えるはず（${noticeText}）`);
  else for (const card of inputOnly) {
    expect(noticeText.includes(card.name), `${label}: 告知に「${card.label}」のApp「${card.name}」の名前がない`);
  }
  expect(noticeText.includes(COMING_SOON_NOTICE) === (comingSoon.length > 0), `${label}: 告知の準備中の文が、準備中のカード ${comingSoon.length} 枚と合わない（${noticeText}）`);
  for (const card of comingSoon) {
    expect(card.label === "準備中", `${label}: 告知で名前を出さない「${card.name}」のカードに札「準備中」がない（${card.label}）`);
  }
  const clipped = await notice.evaluate((element) => [element, ...element.querySelectorAll("strong, p")]
    .filter((part) => part.scrollHeight > part.clientHeight + 1 || part.scrollWidth > part.clientWidth + 1)
    .map((part) => part.tagName.toLowerCase()));
  expect(clipped.length === 0, `${label}: 告知の文が枠で切れている（${clipped.join("、")}）`);
}

async function answerAllUnavailable(route) {
  const response = await route.fetch();
  const features = await response.json();
  await route.fulfill({ response, json: features.map((feature) => ({ ...feature, available: false })) });
}

export default async function homeCompactGarden({ page, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(user) === 200, "園が1つの利用者のログインに失敗した");
  await signedInHome();

  for (const featureCase of FEATURE_CASES) {
    if (featureCase.allUnavailable) await page.route(FEATURES_ROUTE, answerAllUnavailable);
    for (const viewport of VIEWPORTS) {
      const label = `${viewport.name}・${featureCase.name}`;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/");
      await expectCompactGarden(page, expect, label);
      const noticeTitle = page.locator("#home-ai-notice-title");
      await noticeTitle.waitFor();
      const noticeText = (await noticeTitle.textContent()) ?? "";
      expect(PENDING_NOTICE_TITLE.test(noticeText), `${label}: 想定した生成準備中の告知ではない（${noticeText}）`);
      if (featureCase.allUnavailable) expect(noticeText === ALL_PENDING_NOTICE_TITLE, `${label}: 最も長い告知「${ALL_PENDING_NOTICE_TITLE}」が出ていない（${noticeText}）`);
      await expectNoticeNamesPendingApps(page, expect, label);
      expect(await page.evaluate(() => window.scrollY) === 0, `${label}: 読み込み直後に画面がスクロールしている`);
      const measured = await page.locator(".home-quick__name").first().evaluate((title) => {
        const bottomNavigation = document.querySelector(".bottom-navigation");
        const navigationTop = bottomNavigation && getComputedStyle(bottomNavigation).display !== "none"
          ? bottomNavigation.getBoundingClientRect().top
          : window.innerHeight;
        return { bottom: title.getBoundingClientRect().bottom, visibleBottom: Math.min(window.innerHeight, navigationTop) };
      });
      expect(measured.bottom + FONT_MARGIN_PX <= measured.visibleBottom, `${label}: 「すぐ使う」の App 名と見える範囲の下端の間に、フォント差を見込んだ余白 ${FONT_MARGIN_PX}px がない（App 名の下端 ${Math.round(measured.bottom)}px / 見える範囲の下端 ${Math.round(measured.visibleBottom)}px）`);
      await step(`home › 園が1つの利用者を ${viewport.name}（${featureCase.name}）で開く → 園は1行、告知「${noticeText}」と入力のみのApp名が出たまま、「すぐ使う」のApp名が最初の画面に入る`, { screen: "home", fullPage: false });
    }
    if (featureCase.allUnavailable) await page.unroute(FEATURES_ROUTE, answerAllUnavailable);
  }

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/ai/mail");
  await expectCompactGarden(page, expect, "mail 320px");
  await page.getByRole("region", { name: "所属する園" }).scrollIntoViewIfNeeded();
  await step("mail › 園が1つの利用者を 320px で開く → AI App の入力画面でも園は1行", { screen: "mail", fullPage: false });
}
