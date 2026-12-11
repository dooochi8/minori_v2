export const feature = "home-shell";
export const screens = ["mail", "usage", "image-prep", "shared-form", "run", "shared-artifact", "home", "settings", "runs", "shared"];

const GARDEN = "検証もみじ園";
const MIN_TARGET_PX = 44;
const GAP_REM = 0.9;
const GAP_TOLERANCE_PX = 2;

function targets(organizationId) {
  return Object.freeze([
    { screen: "mail", path: "/ai/mail", heading: "メール返信を整える", link: "← ホームへ戻る", back: "/", backScreen: "home", backHeading: /おかえりなさい/u },
    { screen: "usage", path: "/usage", heading: "利用状況", link: "← 設定へ戻る", back: "/settings", backScreen: "settings", backHeading: "設定" },
    { screen: "image-prep", path: "/image-prep", heading: "画像を準備する", link: "← ホームへ戻る", back: "/", backScreen: "home", backHeading: /おかえりなさい/u },
    { screen: "shared-form", path: "/ai/shared-form", heading: "フォームの共通画面", link: "← ホームへ戻る", back: "/", backScreen: "home", backHeading: /おかえりなさい/u },
    { screen: "run", path: "/runs/run-does-not-exist", heading: "AI結果の詳細", link: "← AI結果の一覧へ戻る", settled: "AI結果が見つかりません", back: "/runs", backScreen: "runs", backHeading: "AI結果" },
    { screen: "shared-artifact", path: `/shared/share-does-not-exist?organizationId=${encodeURIComponent(organizationId)}`, heading: "共有された成果物", link: "← 園の共有へ戻る", settled: "共有が見つからないか、表示する権限がありません", back: "/shared", backScreen: "shared", backHeading: "園の共有" },
  ]);
}

async function backLinkLook(link) {
  return link.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect();
    const next = element.nextElementSibling;
    const nextBox = next?.getBoundingClientRect();
    const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const linkColor = getComputedStyle(document.documentElement).getPropertyValue("--app-link").trim();
    const probe = document.createElement("span");
    probe.style.color = linkColor;
    document.body.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    const hits = (y) => [box.left + 1, (box.left + box.right) / 2, box.right - 1].every((x) => element.contains(document.elementFromPoint(x, y)));
    const nextCenter = nextBox === undefined ? null : document.elementFromPoint(nextBox.left + Math.min(nextBox.width / 2, 8), (nextBox.top + nextBox.bottom) / 2);
    return {
      className: element.className, color: style.color, expected, fontSize: style.fontSize, decoration: style.textDecorationLine,
      nextTag: next?.tagName.toLowerCase() ?? "",
      rootFontSize,
      targetHeight: box.height,
      textGap: nextBox === undefined ? Number.NaN : nextBox.top - text.bottom,
      textBelowTargetTop: text.top >= box.top && text.bottom <= box.bottom,
      targetAboveNext: nextBox !== undefined && box.bottom <= nextBox.top + 0.5,
      hitTop: hits(box.top + 1), hitBottom: hits(box.bottom - 1),
      nextNotCoveredByLink: nextCenter !== null && !element.contains(nextCenter),
    };
  });
}

export default async function backLink({ page, step, login, seed, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "園の owner のログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  const looks = [];
  for (const target of targets(owner.garden.organizationId)) {
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.goto(target.path);
      const heading = page.getByRole("heading", { name: target.heading, exact: true, level: 1 });
      await heading.waitFor();
      if (target.settled !== undefined) await page.getByRole("alert").getByRole("heading", { name: target.settled, exact: true }).waitFor();
      const link = page.getByRole("link", { name: target.link, exact: true });
      expect(await link.count() === 1, `${target.screen}: リンク「${target.link}」は1つのはず: ${await link.count()}`);
      const headingTop = (await heading.boundingBox())?.y ?? Number.NaN;
      const linkBottom = await link.evaluate((element) => element.getBoundingClientRect().bottom);
      const look = await backLinkLook(link);
      const label = `${target.screen}（${colorScheme}）`;
      expect(linkBottom <= headingTop + 0.5, `${label}: 戻るリンクが見出しの上にない`);
      expect(look.className === "back-link", `${target.screen}: 戻るリンクは共通の部品のはず: ${look.className}`);
      expect(look.color === look.expected, `${label}: 戻るリンクの色は --app-link のはず: ${look.color} / ${look.expected}`);
      expect(look.targetHeight >= MIN_TARGET_PX, `${label}: 戻るリンクの押せる範囲の高さは ${MIN_TARGET_PX}px 以上のはず: ${look.targetHeight}`);
      expect(look.textBelowTargetTop, `${label}: 戻るリンクの文字が押せる範囲の中にない`);
      expect(look.hitTop && look.hitBottom, `${label}: 押せる範囲の上端・下端で戻るリンクに当たらない`);
      expect(look.targetAboveNext && look.nextNotCoveredByLink, `${label}: 戻るリンクの押せる範囲が次の要素（${look.nextTag}）にかぶっている`);
      const expectedGap = look.rootFontSize * GAP_REM;
      expect(Math.abs(look.textGap - expectedGap) <= GAP_TOLERANCE_PX, `${label}: 戻るリンクの文字の下端から次の要素（${look.nextTag}）までは ${GAP_REM}rem（${expectedGap}px）前後のはず: ${look.textGap.toFixed(1)}px`);
      looks.push({ ...look, screen: target.screen, colorScheme });
      await step(`${label} › リンク「${target.link}」が見出しの上にある（文字の下端→${look.nextTag} ${look.textGap.toFixed(1)}px、押せる高さ ${look.targetHeight.toFixed(1)}px）`, { screen: target.screen, fullPage: false });
    }
    await page.getByRole("link", { name: target.link, exact: true }).click();
    await page.waitForURL((url) => url.pathname === target.back);
    await page.getByRole("heading", { name: target.backHeading, exact: true }).first().waitFor();
    await step(`${target.screen} › リンク「${target.link}」→ ${target.back}`, { screen: target.backScreen, fullPage: false });
  }
  const shapes = new Set(looks.map(({ fontSize, decoration }) => `${fontSize}|${decoration}`));
  expect(shapes.size === 1, `戻るリンクの大きさ・下線が画面ごとに違う: ${[...shapes].join(" / ")}`);
  const gaps = looks.map(({ textGap }) => textGap);
  expect(Math.max(...gaps) - Math.min(...gaps) <= 1, `戻るリンクの文字の下端から次の要素までの間隔が画面ごとに違う: ${looks.map(({ screen, colorScheme, textGap }) => `${screen}/${colorScheme}=${textGap.toFixed(1)}`).join(" ")}`);
  await page.emulateMedia({ colorScheme: null });
}
