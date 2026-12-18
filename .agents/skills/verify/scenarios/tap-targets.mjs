export const feature = "screens";
export const screens = ["login", "register", "legal", "support", "home", "settings", "youroku"];

const WIDTHS = Object.freeze([320, 390, 1280]);
const TOUCH_FLOOR = 44;
const INLINE_FLOOR = 24;

const SESSION_ROUTE = "**/api/auth/get-session";
const SESSION_UNAVAILABLE = Object.freeze({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "UNAVAILABLE", message: "unavailable" }) });

const link = (page, name) => page.getByRole("link", { name, exact: true });
const logo = (page) => page.getByRole("link", { name: /^minori( ホーム)?$/u }).filter({ visible: true });

const SIGNED_OUT = Object.freeze([
  {
    screen: "register",
    path: "/register",
    ready: (page) => page.getByRole("button", { name: "アカウントを作成", exact: true }),
    targets: (page) => [
      { name: "ロゴ", locator: logo(page), floor: TOUCH_FLOOR },
      { name: "利用規約", locator: link(page, "利用規約"), floor: TOUCH_FLOOR },
      { name: "プライバシーポリシー", locator: link(page, "プライバシーポリシー"), floor: TOUCH_FLOOR },
      { name: "同意のチェック", locator: page.getByRole("checkbox"), floor: TOUCH_FLOOR },
      { name: "本文内リンク「ログイン」", locator: link(page, "ログイン"), floor: INLINE_FLOOR },
      { name: "リンク「サポート」", locator: link(page, "サポート"), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "login",
    path: "/login",
    ready: (page) => page.getByRole("button", { name: "ログイン", exact: true }),
    targets: (page) => [
      { name: "ロゴ", locator: logo(page), floor: TOUCH_FLOOR },
      { name: "本文内リンク「新規登録」", locator: link(page, "新規登録"), floor: INLINE_FLOOR },
      { name: "リンク「サポート」", locator: link(page, "サポート"), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "support",
    path: "/support",
    ready: (page) => link(page, "メールで問い合わせる"),
    targets: (page) => [
      { name: "ロゴ", locator: logo(page), floor: TOUCH_FLOOR },
      { name: "問い合わせ先のアドレス", locator: page.getByRole("link", { name: /@/u }), floor: TOUCH_FLOOR },
      { name: "リンク「メールで問い合わせる」", locator: link(page, "メールで問い合わせる"), floor: TOUCH_FLOOR },
      { name: "本文内リンク「設定」", locator: link(page, "設定"), floor: INLINE_FLOOR },
      { name: "利用規約", locator: link(page, "利用規約"), floor: TOUCH_FLOOR },
      { name: "プライバシーポリシー", locator: link(page, "プライバシーポリシー"), floor: TOUCH_FLOOR },
      { name: "リンク「ログイン画面へ」", locator: link(page, "ログイン画面へ"), floor: TOUCH_FLOOR },
      { name: "リンク「ホームへ」", locator: link(page, "ホームへ"), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "legal",
    path: "/legal/unknown",
    ready: (page) => link(page, "プライバシーポリシー"),
    targets: (page) => [
      { name: "ロゴ", locator: logo(page), floor: TOUCH_FLOOR },
      { name: "本文内リンク「利用規約」", locator: link(page, "利用規約"), floor: INLINE_FLOOR },
      { name: "本文内リンク「プライバシーポリシー」", locator: link(page, "プライバシーポリシー"), floor: INLINE_FLOOR },
    ],
  },
  {
    screen: "home",
    path: "/",
    session: SESSION_UNAVAILABLE,
    ready: (page) => page.getByRole("heading", { name: "ログイン状態を確認できません" }),
    targets: (page) => [
      { name: "ロゴ", locator: logo(page), floor: TOUCH_FLOOR },
      { name: "リンク「ログイン画面を開く」", locator: link(page, "ログイン画面を開く"), floor: TOUCH_FLOOR },
    ],
  },
]);

const SIGNED_IN = Object.freeze([
  {
    screen: "home",
    path: "/",
    ready: (page) => page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }),
    targets: (page) => [
      { name: "ロゴ", locator: logo(page), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "settings",
    path: "/settings",
    ready: (page) => page.getByText(/に同意$/u).first(),
    targets: (page) => [
      { name: "利用規約", locator: link(page, "利用規約"), floor: TOUCH_FLOOR },
      { name: "プライバシーポリシー", locator: link(page, "プライバシーポリシー"), floor: TOUCH_FLOOR },
      { name: "表示テーマ「ライト」", locator: page.getByRole("radio", { name: /^ライト/u }), floor: TOUCH_FLOOR },
      { name: "リンク「サポートを開く」", locator: link(page, "サポートを開く"), floor: TOUCH_FLOOR },
    ],
  },
  {
    screen: "register",
    path: "/register",
    ready: (page) => link(page, "ホームへ進む"),
    targets: (page) => [
      { name: "本文内リンク「ログイン画面」", locator: link(page, "ログイン画面"), floor: INLINE_FLOOR },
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
    if (root.scrollWidth > root.clientWidth) problems.push(`横溢れ ${root.scrollWidth}px / ${root.clientWidth}px`);
    const pinned = (element) => {
      for (let node = element; node !== null; node = node.parentElement) {
        if (["fixed", "sticky"].includes(getComputedStyle(node).position)) return true;
      }
      return false;
    };
    const visible = (element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
    };
    const name = (element) => (element.textContent || element.getAttribute("aria-label") || element.tagName).trim().slice(0, 20);
    const controls = [...document.querySelectorAll("a[href], button, input, select, textarea, summary")]
      .filter((control) => visible(control) && !pinned(control));
    const hitAreas = (control) => {
      const after = getComputedStyle(control, "::after");
      if (after.content !== "none" && after.position === "absolute") {
        if (after.transform === "none") return null;
        const box = control.getBoundingClientRect();
        const width = parseFloat(after.width);
        const height = parseFloat(after.height);
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        return [{ left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 }];
      }
      return [...control.getClientRects()];
    };
    const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const found = new Set();
    for (const control of controls) {
      const areas = hitAreas(control);
      if (areas === null) {
        found.add(`「${name(control)}」の ::after が中心に置かれていないため測れない`);
        continue;
      }
      for (const other of controls) {
        if (other === control || other.contains(control) || control.contains(other)) continue;
        if (control.labels?.[0]?.contains(other) || other.labels?.[0]?.contains(control)) continue;
        const otherBoxes = [...other.getClientRects()];
        if (areas.some((area) => otherBoxes.some((box) => overlaps(area, box)))) {
          found.add(`「${name(control)}」の当たり判定が「${name(other)}」に重なる`);
        }
      }
    }
    return [...problems, ...found];
  });
}

function targetProblems(name, extent, floor) {
  const problems = [];
  if (extent.height < floor) problems.push(`${name}: 当たり判定の高さ ${extent.height}px（${floor}px以上のはず）`);
  if (extent.width < floor) problems.push(`${name}: 当たり判定の幅 ${extent.width}px（${floor}px以上のはず）`);
  return problems;
}

async function measureScreen({ page, step, expect }, entry, width) {
  const answer = (route) => route.fulfill(entry.session);
  if (entry.session) await page.route(SESSION_ROUTE, answer);
  await page.goto(entry.path);
  await entry.ready(page).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const problems = [];
  const rows = [];
  for (const target of entry.targets(page)) {
    const count = await target.locator.count();
    expect(count === 1, `幅${width} ${entry.screen} › ${target.name} が${count}件（1件のはず）`);
    const extent = await hitExtent(target.locator);
    problems.push(...targetProblems(`幅${width} ${entry.screen} › ${target.name}`, extent, target.floor));
    rows.push(`${target.name} ${extent.width}×${extent.height}px（要素の箱 ${extent.visual.width}×${extent.visual.height}px）`);
  }
  for (const problem of await pageProblems(page)) problems.push(`幅${width} ${entry.screen}: ${problem}`);
  const label = entry.session ? `get-session ${entry.session.status} の ${entry.screen}` : entry.screen;
  await step(`幅 ${width}px：${label} › ${rows.join("、")}`, { screen: entry.screen, fullPage: true });
  if (entry.session) await page.unroute(SESSION_ROUTE, answer);
  return problems;
}

export default async function tapTargets(context) {
  const { page, login, signedInHome, account, logout, options, expect } = context;
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  const problems = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 1280 ? 844 : 800 });
    for (const entry of SIGNED_OUT) problems.push(...await measureScreen(context, entry, width));
    expect(await login(user) === 200, "ログインに失敗した");
    await signedInHome();
    for (const entry of SIGNED_IN) problems.push(...await measureScreen(context, entry, width));
    await logout();
  }
  expect(problems.length === 0, `タップ領域が足りない:\n${problems.join("\n")}`);
}
