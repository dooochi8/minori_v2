export const feature = "screens";
export const screens = ["login", "register", "verify-email", "legal", "home", "settings", "mail"];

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
const SUBPIXEL_TOLERANCE = 0.5;
const LEAVE_DIALOG_INPUT = "safe-area の確認用の入力";

export function usableArea(device) {
  return { top: device.insets.top, right: device.width - device.insets.right, bottom: device.height - device.insets.bottom, left: device.insets.left };
}

export function insetIntrusions(boxes, device) {
  const area = usableArea(device);
  const beyond = (value, limit) => value - limit > SUBPIXEL_TOLERANCE;
  return boxes
    .filter((box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < device.height)
    .map((box) => ({
      label: box.label,
      box,
      edges: [
        beyond(area.top, box.top) ? "top" : null,
        beyond(area.left, box.left) ? "left" : null,
        beyond(box.right, area.right) ? "right" : null,
        box.pinned && beyond(box.bottom, area.bottom) ? "bottom" : null,
      ].filter((edge) => edge !== null),
    }))
    .filter((intrusion) => intrusion.edges.length > 0);
}

const EDGE_NAMES = Object.freeze({ top: "上", right: "右", bottom: "下", left: "左" });

function describeIntrusion({ label, box, edges }, device) {
  const area = usableArea(device);
  const sides = edges.map((edge) => EDGE_NAMES[edge]).join("・");
  return `${label} が${sides}のセーフエリアに入る（上 ${Math.round(box.top)}・下 ${Math.round(box.bottom)}・左 ${Math.round(box.left)}・右 ${Math.round(box.right)}px、使える範囲 上 ${area.top}・下 ${area.bottom}・左 ${area.left}・右 ${area.right}px）`;
}

async function contentBoxes(page) {
  return page.evaluate(() => {
    function isPinned(element) {
      for (let node = element; node instanceof Element; node = node.parentElement) {
        if (getComputedStyle(node).position === "fixed") return true;
      }
      return false;
    }
    const selector = "a, button, input, select, textarea, h1, h2, h3, p, li, label, summary, strong, img, svg, [role=status]";
    return [...document.querySelectorAll(selector)]
      .filter((element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest(".skip-link"))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const pinned = isPinned(element);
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

async function checkScreen(page, device, target, { step, expectSoftly }) {
  await page.goto(target.path);
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  const intrusions = [...insetIntrusions(await contentBoxes(page), device).map((intrusion) => describeIntrusion(intrusion, device)), ...await skipLinkProblems(page, device)];
  const { top, right, bottom, left } = device.insets;
  expectSoftly(intrusions.length === 0, intrusionMessage(intrusions.map((text) => `${device.name} ${target.path}: ${text}`)));
  await step(`${target.path} を ${device.name}（セーフエリア 上 ${top}・右 ${right}・下 ${bottom}・左 ${left}px）で開く → 重なり ${intrusions.length} 件`, { screen: target.screen, fullPage: false });
}

async function checkLeaveDialog(page, device, { step, expectSoftly }) {
  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill(LEAVE_DIALOG_INPUT);
  await page.getByRole("navigation").filter({ visible: true }).getByRole("link", { name: "ホーム", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await dialog.waitFor();
  const box = await dialog.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { label: "dialog「入力内容を破棄しますか？」", top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height, pinned: true };
  });
  const problems = insetIntrusions([box], device).map((intrusion) => describeIntrusion(intrusion, device));
  expectSoftly(problems.length === 0, intrusionMessage(problems.map((text) => `${device.name} /ai/mail: ${text}`)));
  await step(`/ai/mail で入力したままナビ「ホーム」を ${device.name} で押す → 確認ダイアログの重なり ${problems.length} 件`, { screen: "mail", fullPage: false });
  await dialog.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
}

async function applyDevice(page, cdp, device) {
  await page.setViewportSize({ width: device.width, height: device.height });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: device.insets });
}

async function checkDevices(page, cdp, targets, checks) {
  for (const device of DEVICES) {
    await applyDevice(page, cdp, device);
    for (const target of targets) await checkScreen(page, device, target, checks);
  }
}

function intrusionMessage(intrusions) {
  return intrusions.map((intrusion) => `セーフエリアへの重なり: ${intrusion}`).join("\n");
}

export default async function safeArea({ page, context, step, login, signedInHome, account, options, expect, expectNoProblems }) {
  const cdp = await context.newCDPSession(page);
  const checks = { step, expectSoftly };
  await checkDevices(page, cdp, SIGNED_OUT_SCREENS, checks);

  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await checkDevices(page, cdp, SIGNED_IN_SCREENS, checks);
  for (const device of DEVICES) {
    await applyDevice(page, cdp, device);
    await checkLeaveDialog(page, device, checks);
  }
}
