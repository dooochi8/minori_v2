export const feature = "screens";
export const screens = ["login", "register", "verify-email", "legal", "home", "settings"];

export const DEVICES = Object.freeze([
  { name: "iPhone 17 Pro 縦", width: 402, height: 874, insets: { top: 62, right: 0, bottom: 34, left: 0 } },
  { name: "iPhone 17 Pro 横", width: 874, height: 402, insets: { top: 0, right: 62, bottom: 21, left: 62 } },
]);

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

const SKIP_LINK_FOCUS_TIMEOUT = 2000;

export function insetIntrusions(boxes, device) {
  const area = { top: device.insets.top, right: device.width - device.insets.right, bottom: device.height - device.insets.bottom, left: device.insets.left };
  return boxes
    .filter((box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < device.height)
    .filter((box) => box.top < area.top || box.left < area.left || box.right > area.right || (box.pinned && box.bottom > area.bottom))
    .map((box) => `${box.label}（上 ${Math.round(box.top)}・下 ${Math.round(box.bottom)}・左 ${Math.round(box.left)}・右 ${Math.round(box.right)}px、使える範囲 上 ${area.top}・下 ${area.bottom}・左 ${area.left}・右 ${area.right}px）`);
}

async function contentBoxes(page) {
  return page.evaluate(() => {
    const selector = "a, button, input, select, textarea, h1, h2, h3, p, li, label, summary, strong, img, svg, [role=status]";
    return [...document.querySelectorAll(selector)]
      .filter((element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest(".skip-link"))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        let pinned = false;
        for (let node = element; node instanceof Element && !pinned; node = node.parentElement) pinned = getComputedStyle(node).position === "fixed";
        const name = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\s+/gu, " ").slice(0, 24);
        return { label: `${element.tagName.toLowerCase()}「${name}」`, top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height, pinned };
      });
  });
}

async function skipLinkBox(page) {
  return page.locator(".skip-link").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });
}

async function skipLinkProblems(page, device) {
  if (await page.locator(".skip-link").count() === 0) return [];
  const problems = [];
  const hidden = await skipLinkBox(page);
  if (hidden.bottom > 0) problems.push(`フォーカス前の「本文へ移動」が画面に見えている（下端 ${Math.round(hidden.bottom)}px）`);
  await page.keyboard.press("Tab");
  const focusedFirst = await page.waitForFunction(() => document.activeElement?.classList.contains("skip-link"), undefined, { timeout: SKIP_LINK_FOCUS_TIMEOUT }).then(() => true, () => false);
  if (!focusedFirst) return [...problems, "最初の Tab で「本文へ移動」にフォーカスが移らない"];
  const focused = await skipLinkBox(page);
  if (focused.top < device.insets.top) problems.push(`フォーカスした「本文へ移動」がセーフエリアに重なる（上端 ${Math.round(focused.top)}px）`);
  await page.locator(".skip-link").blur();
  return problems;
}

async function checkScreen(page, device, target, step) {
  await page.goto(target.path);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  const intrusions = [...insetIntrusions(await contentBoxes(page), device), ...await skipLinkProblems(page, device)];
  const { top, right, bottom, left } = device.insets;
  await step(`${target.path} を ${device.name}（セーフエリア 上 ${top}・右 ${right}・下 ${bottom}・左 ${left}px）で開く → 重なり ${intrusions.length} 件`, { screen: target.screen, fullPage: false });
  return intrusions.map((text) => `${device.name} ${target.path}: ${text}`);
}

async function checkDevices(page, browserSettings, targets, step) {
  const intrusions = [];
  for (const device of DEVICES) {
    await page.setViewportSize({ width: device.width, height: device.height });
    await browserSettings.send("Emulation.setSafeAreaInsetsOverride", { insets: device.insets });
    for (const target of targets) intrusions.push(...await checkScreen(page, device, target, step));
  }
  return intrusions;
}

export default async function safeArea({ page, context, step, login, account, options, expect }) {
  const browserSettings = await context.newCDPSession(page);
  const intrusions = await checkDevices(page, browserSettings, SIGNED_OUT_SCREENS, step);

  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  intrusions.push(...await checkDevices(page, browserSettings, SIGNED_IN_SCREENS, step));

  expect(intrusions.length === 0, `ステータスバー・Dynamic Island・センサー・ホームインジケーターの範囲に表示が重なる:\n${intrusions.join("\n")}`);
}
