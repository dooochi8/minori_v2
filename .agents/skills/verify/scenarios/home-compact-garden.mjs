export const feature = "home-shell";
export const screens = ["home", "mail"];

const GARDEN = "検証ひとつ園";
const PENDING_NOTICE_TITLE = /^(生成の準備中のAppがあります|AI Appの生成は準備中です)$/u;
const PENDING_READINESS = new Set(["入力のみ", "準備中"]);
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
  const notice = page.locator(".home-hero__note");
  expect(await notice.isVisible(), `${label}: 告知が見えない`);
  const noticeText = await notice.innerText();
  const cards = await page.locator(".ai-app-card").evaluateAll((elements) => elements.map((card) => ({
    name: card.querySelector("h3")?.textContent ?? "",
    readiness: card.querySelector(".ai-app-card__status")?.textContent ?? "",
  })));
  const pending = cards.filter((card) => PENDING_READINESS.has(card.readiness));
  expect(pending.length > 0, `${label}: 準備中か入力のみのAppがない（告知ありの条件を作れていない）`);
  for (const card of pending) {
    expect(noticeText.includes(card.name), `${label}: 告知に「${card.readiness}」のApp「${card.name}」の名前がない`);
  }
  const clipped = await notice.evaluate((element) => [element, ...element.querySelectorAll("strong, p")]
    .filter((part) => part.scrollHeight > part.clientHeight + 1 || part.scrollWidth > part.clientWidth + 1)
    .map((part) => part.tagName.toLowerCase()));
  expect(clipped.length === 0, `${label}: 告知の文が枠で切れている（${clipped.join("、")}）`);
}

export default async function homeCompactGarden({ page, step, login, seed, expect }) {
  const user = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(user) === 200, "園が1つの利用者のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/");
    await expectCompactGarden(page, expect, viewport.name);
    const noticeTitle = page.locator("#home-ai-notice-title");
    await noticeTitle.waitFor();
    const noticeText = (await noticeTitle.textContent()) ?? "";
    expect(PENDING_NOTICE_TITLE.test(noticeText), `${viewport.name}: 想定した生成準備中の告知ではない（${noticeText}）`);
    await expectNoticeNamesPendingApps(page, expect, viewport.name);
    const measured = await page.locator(".ai-app-card h3").first().evaluate((title) => {
      const bottomNavigation = document.querySelector(".bottom-navigation");
      const navigationTop = bottomNavigation && getComputedStyle(bottomNavigation).display !== "none"
        ? bottomNavigation.getBoundingClientRect().top
        : window.innerHeight;
      const noticeBottom = document.querySelector(".home-hero__note")?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY;
      return { bottom: title.getBoundingClientRect().bottom, top: title.getBoundingClientRect().top, noticeBottom, visibleBottom: Math.min(window.innerHeight, navigationTop) };
    });
    expect(measured.noticeBottom <= measured.top, `${viewport.name}: 告知が AI App のカード名に重なる（告知の下端 ${Math.round(measured.noticeBottom)}px / カード名の上端 ${Math.round(measured.top)}px）`);
    expect(measured.bottom <= measured.visibleBottom, `${viewport.name}: 最初の画面に AI App のカード名が入らない（カード名の下端 ${Math.round(measured.bottom)}px / 見える範囲の下端 ${Math.round(measured.visibleBottom)}px）`);
    await step(`home › 園が1つの利用者を ${viewport.name} で開く → 園は1行、告知「${noticeText}」と準備中のApp名が出たまま、AI Appのカード名が最初の画面に入る`, { screen: "home", fullPage: false });
  }

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/ai/mail");
  await expectCompactGarden(page, expect, "mail 320px");
  await page.getByRole("region", { name: "所属する園" }).scrollIntoViewIfNeeded();
  await step("mail › 園が1つの利用者を 320px で開く → AI App の入力画面でも園は1行", { screen: "mail", fullPage: false });
}
