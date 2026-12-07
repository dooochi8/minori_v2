export const feature = "screens";
export const screens = ["login", "register", "verify-email", "legal", "home", "settings"];

export const DEVICE = Object.freeze({ name: "iPhone 17 Pro 縦", width: 402, height: 874, insets: { top: 62, right: 0, bottom: 34, left: 0 } });

const SIGNED_OUT_SCREENS = Object.freeze([
  { screen: "login", path: "/login" },
  { screen: "register", path: "/register" },
  { screen: "verify-email", path: "/verify-email" },
  { screen: "legal", path: "/legal/terms" },
]);

const SIGNED_IN_SCREENS = Object.freeze([
  { screen: "home", path: "/" },
  { screen: "settings", path: "/settings" },
]);

export function insetIntrusions(boxes, viewport, insets) {
  const top = insets.top;
  const bottom = viewport.height - insets.bottom;
  return boxes
    .filter((box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < viewport.height)
    .filter((box) => box.top < top || (box.pinned && box.bottom > bottom))
    .map((box) => `${box.label}（上端 ${Math.round(box.top)}px・下端 ${Math.round(box.bottom)}px、使える範囲 ${top}〜${bottom}px）`);
}

async function contentBoxes(page) {
  return page.evaluate(() => {
    const selector = "a, button, input, select, textarea, h1, h2, h3, p, label, summary, [role=status]";
    return [...document.querySelectorAll(selector)]
      .filter((element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest(".skip-link"))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        let pinned = false;
        for (let node = element; node instanceof Element && !pinned; node = node.parentElement) pinned = getComputedStyle(node).position === "fixed";
        const name = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\s+/gu, " ").slice(0, 24);
        return { label: `${element.tagName.toLowerCase()}「${name}」`, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height, pinned };
      });
  });
}

async function skipLinkProblems(page) {
  const link = page.locator(".skip-link");
  if (await link.count() === 0) return [];
  const problems = [];
  const hidden = await link.boundingBox();
  if (hidden.y + hidden.height > 0) problems.push(`フォーカス前の「本文へ移動」が画面に見えている（下端 ${Math.round(hidden.y + hidden.height)}px）`);
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.activeElement?.classList.contains("skip-link"));
  const focused = await link.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });
  if (focused.top < DEVICE.insets.top) problems.push(`フォーカスした「本文へ移動」がセーフエリアに重なる（上端 ${Math.round(focused.top)}px）`);
  await link.evaluate((element) => element.blur());
  return problems;
}

async function checkScreen(page, target, step) {
  await page.goto(target.path);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  const intrusions = [...insetIntrusions(await contentBoxes(page), page.viewportSize(), DEVICE.insets), ...await skipLinkProblems(page)];
  await step(`${target.path} を ${DEVICE.name}（上 ${DEVICE.insets.top}px・下 ${DEVICE.insets.bottom}px のセーフエリア）で開く → 重なり ${intrusions.length} 件`, { screen: target.screen, fullPage: false });
  return intrusions.map((text) => `${target.path}: ${text}`);
}

export default async function safeArea({ page, context, step, login, account, options, expect }) {
  await page.setViewportSize({ width: DEVICE.width, height: DEVICE.height });
  const browserSettings = await context.newCDPSession(page);
  await browserSettings.send("Emulation.setSafeAreaInsetsOverride", { insets: DEVICE.insets });

  const intrusions = [];
  for (const target of SIGNED_OUT_SCREENS) intrusions.push(...await checkScreen(page, target, step));

  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  for (const target of SIGNED_IN_SCREENS) intrusions.push(...await checkScreen(page, target, step));

  expect(intrusions.length === 0, `ステータスバー・Dynamic Island・ホームインジケーターの範囲に表示が重なる:\n${intrusions.join("\n")}`);
}
