export const feature = "screens";
export const screens = ["login", "register", "legal", "home", "settings", "youroku"];

const WIDTHS = Object.freeze([320, 390]);
const TOUCH_FLOOR = 44;
const INLINE_FLOOR = 24;

const SIGNED_OUT = Object.freeze([
  {
    screen: "register",
    path: "/register",
    ready: (page) => page.getByRole("button", { name: "アカウントを作成", exact: true }),
    targets: (page) => [
      { name: "ロゴ", locator: page.getByRole("link", { name: "minori", exact: true }), floor: TOUCH_FLOOR },
      { name: "利用規約", locator: page.getByRole("link", { name: "利用規約", exact: true }), floor: TOUCH_FLOOR },
      { name: "プライバシーポリシー", locator: page.getByRole("link", { name: "プライバシーポリシー", exact: true }), floor: TOUCH_FLOOR },
      { name: "同意のチェック", locator: page.getByRole("checkbox"), floor: TOUCH_FLOOR },
      { name: "本文内リンク「ログイン」", locator: page.getByRole("link", { name: "ログイン", exact: true }), floor: INLINE_FLOOR },
    ],
  },
  {
    screen: "login",
    path: "/login",
    ready: (page) => page.getByRole("button", { name: "ログイン", exact: true }),
    targets: (page) => [
      { name: "ロゴ", locator: page.getByRole("link", { name: "minori", exact: true }), floor: TOUCH_FLOOR },
      { name: "本文内リンク「新規登録」", locator: page.getByRole("link", { name: "新規登録", exact: true }), floor: INLINE_FLOOR },
    ],
  },
  {
    screen: "legal",
    path: "/legal/unknown",
    ready: (page) => page.getByRole("link", { name: "プライバシーポリシー", exact: true }),
    targets: (page) => [
      { name: "ロゴ", locator: page.getByRole("link", { name: "minori", exact: true }), floor: TOUCH_FLOOR },
      { name: "本文内リンク「利用規約」", locator: page.getByRole("link", { name: "利用規約", exact: true }), floor: INLINE_FLOOR },
      { name: "本文内リンク「プライバシーポリシー」", locator: page.getByRole("link", { name: "プライバシーポリシー", exact: true }), floor: INLINE_FLOOR },
    ],
  },
]);

const SIGNED_IN = Object.freeze([
  {
    screen: "home",
    path: "/",
    ready: (page) => page.getByRole("link", { name: "設定を開く", exact: true }),
    targets: (page) => [
      { name: "ロゴ", locator: page.getByRole("banner").getByRole("link", { name: "minori", exact: true }), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "settings",
    path: "/settings",
    ready: (page) => page.getByText(/に同意$/u).first(),
    targets: (page) => [
      { name: "利用規約", locator: page.getByRole("link", { name: "利用規約", exact: true }), floor: TOUCH_FLOOR },
      { name: "プライバシーポリシー", locator: page.getByRole("link", { name: "プライバシーポリシー", exact: true }), floor: TOUCH_FLOOR },
      { name: "表示テーマ「ライト」", locator: page.getByRole("radio", { name: /^ライト/u }), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "register",
    path: "/register",
    ready: (page) => page.getByRole("link", { name: "ホームへ進む", exact: true }),
    targets: (page) => [
      { name: "本文内リンク「ログイン画面」", locator: page.getByRole("link", { name: "ログイン画面", exact: true }), floor: INLINE_FLOOR },
    ],
  },
  {
    screen: "youroku",
    path: "/ai/youroku",
    ready: (page) => page.getByRole("checkbox", { name: "現在の3欄を次の生成に引き継ぐ", exact: true }),
    targets: (page) => [
      { name: "引き継ぎのチェック", locator: page.getByRole("checkbox", { name: "現在の3欄を次の生成に引き継ぐ", exact: true }), floor: TOUCH_FLOOR },
    ],
  },
]);

function hitExtent(locator) {
  return locator.evaluate((target) => {
    target.scrollIntoView({ block: "center", inline: "center" });
    const owner = target.labels?.[0] ?? null;
    const hits = (x, y) => {
      const found = document.elementFromPoint(x, y);
      if (found === null) return false;
      return target.contains(found) || (owner !== null && owner.contains(found));
    };
    const box = target.getClientRects()[0];
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const reach = (dx, dy) => {
      let distance = 0;
      while (distance < 200 && hits(x + dx * (distance + 1), y + dy * (distance + 1))) distance += 1;
      return distance;
    };
    return {
      width: reach(-1, 0) + reach(1, 0) + 1,
      height: reach(0, -1) + reach(0, 1) + 1,
      visual: { width: Math.round(box.width), height: Math.round(box.height) },
    };
  });
}

function pageProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const root = document.documentElement;
    if (root.scrollWidth > window.innerWidth) problems.push(`横溢れ ${root.scrollWidth}px / ${window.innerWidth}px`);
    const pinned = (element) => {
      for (let node = element; node !== null; node = node.parentElement) {
        if (["fixed", "sticky"].includes(getComputedStyle(node).position)) return true;
      }
      return false;
    };
    const controls = document.querySelectorAll("a[href], button, input, select, textarea, summary");
    for (const control of controls) {
      const box = control.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || box.bottom < 0 || box.top > window.innerHeight) continue;
      if (getComputedStyle(control).visibility === "hidden") continue;
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (x < 0 || x > window.innerWidth) continue;
      const found = document.elementFromPoint(x, y);
      if (found === null || control.contains(found) || found.contains(control)) continue;
      const owner = control.labels?.[0];
      if (owner !== undefined && owner.contains(found)) continue;
      const covering = found.closest("a[href], button, label");
      if (covering !== null && covering !== control && !pinned(covering)) {
        problems.push(`「${(control.textContent || control.getAttribute("aria-label") || control.tagName).trim().slice(0, 20)}」の中心を「${covering.textContent.trim().slice(0, 20)}」の当たり判定が覆う`);
      }
    }
    return problems;
  });
}

function targetProblems(name, extent, floor) {
  const problems = [];
  if (extent.height < floor) problems.push(`${name}: 当たり判定の高さ ${extent.height}px（${floor}px以上のはず）`);
  if (extent.width < floor) problems.push(`${name}: 当たり判定の幅 ${extent.width}px（${floor}px以上のはず）`);
  return problems;
}

async function measureScreen({ page, step, expect }, entry, width, problems) {
  await page.goto(entry.path);
  await entry.ready(page).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const rows = [];
  for (const target of entry.targets(page)) {
    const count = await target.locator.count();
    expect(count === 1, `幅${width} ${entry.screen} › ${target.name} が${count}件（1件のはず）`);
    const extent = await hitExtent(target.locator);
    problems.push(...targetProblems(`幅${width} ${entry.screen} › ${target.name}`, extent, target.floor));
    rows.push(`${target.name} ${extent.width}×${extent.height}px（要素の箱 ${extent.visual.width}×${extent.visual.height}px）`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const problem of await pageProblems(page)) problems.push(`幅${width} ${entry.screen}: ${problem}`);
  await step(`幅 ${width}px：${entry.screen} › ${rows.join("、")}`, { screen: entry.screen, fullPage: true });
}

export default async function tapTargets(context) {
  const { page, login, account, logout, options, expect } = context;
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  const problems = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    for (const entry of SIGNED_OUT) await measureScreen(context, entry, width, problems);
    expect(await login(user) === 200, "ログインに失敗した");
    for (const entry of SIGNED_IN) await measureScreen(context, entry, width, problems);
    await logout();
  }
  expect(problems.length === 0, `タップ領域が足りない:\n${problems.join("\n")}`);
}
