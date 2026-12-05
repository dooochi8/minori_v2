export const feature = "home-shell";
export const screens = ["mail", "usage", "image-prep", "shared-form", "home", "settings"];

const GARDEN = "検証もみじ園";

const TARGETS = Object.freeze([
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える", link: "← ホームへ戻る", back: "/", backHeading: /おかえりなさい/u },
  { screen: "usage", path: "/usage", heading: "利用状況", link: "← 設定へ戻る", back: "/settings", backHeading: "設定" },
  { screen: "image-prep", path: "/image-prep", heading: "画像を準備する", link: "← ホームへ戻る", back: "/", backHeading: /おかえりなさい/u },
  { screen: "shared-form", path: "/ai/shared-form", heading: "フォームの共通画面", link: "← ホームへ戻る", back: "/", backHeading: /おかえりなさい/u },
]);

async function backLinkLook(link, heading) {
  const headingTop = (await heading.boundingBox())?.y ?? Number.NaN;
  return link.evaluate((element, headingTop) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const next = element.nextElementSibling?.getBoundingClientRect();
    const linkColor = getComputedStyle(document.documentElement).getPropertyValue("--app-link").trim();
    const probe = document.createElement("span");
    probe.style.color = linkColor;
    document.body.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return {
      className: element.className, color: style.color, expected, fontSize: style.fontSize, decoration: style.textDecorationLine,
      aboveHeading: box.bottom <= headingTop, gapToNext: next === undefined ? Number.NaN : Math.round(next.top - box.bottom),
    };
  }, headingTop);
}

export default async function backLink({ page, step, login, seed, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "園の owner のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const looks = [];
  for (const target of TARGETS) {
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.goto(target.path);
      await page.getByRole("heading", { name: target.heading, exact: true }).waitFor();
      const heading = page.getByRole("heading", { name: target.heading, exact: true, level: 1 });
      const link = page.getByRole("link", { name: target.link, exact: true });
      expect(await link.count() === 1, `${target.screen}: リンク「${target.link}」は1つのはず: ${await link.count()}`);
      const look = await backLinkLook(link, heading);
      expect(look.aboveHeading, `${target.screen}（${colorScheme}）: 戻るリンクが見出しの上にない`);
      expect(look.className === "back-link", `${target.screen}: 戻るリンクは共通の部品のはず: ${look.className}`);
      expect(look.color === look.expected, `${target.screen}（${colorScheme}）: 戻るリンクの色は --app-link のはず: ${look.color} / ${look.expected}`);
      looks.push({ ...look, screen: target.screen, colorScheme });
      await step(`${target.screen}（${colorScheme}）› リンク「${target.link}」が見出しの上にある`, { screen: target.screen, fullPage: false });
    }
    await page.getByRole("link", { name: target.link, exact: true }).click();
    await page.waitForURL((url) => url.pathname === target.back);
    await page.getByRole("heading", { name: target.backHeading, exact: true }).first().waitFor();
    await step(`${target.screen} › リンク「${target.link}」→ ${target.back}`, { screen: target.back === "/" ? "home" : "settings", fullPage: false });
  }
  const shapes = new Set(looks.map(({ fontSize, decoration }) => `${fontSize}|${decoration}`));
  expect(shapes.size === 1, `戻るリンクの大きさ・下線が画面ごとに違う: ${[...shapes].join(" / ")}`);
  const gaps = looks.map(({ gapToNext }) => gapToNext);
  expect(gaps.every((gap) => Number.isFinite(gap) && Math.abs(gap - gaps[0]) <= 1), `戻るリンクと次の要素の間隔が画面ごとに違う: ${looks.map(({ screen, colorScheme, gapToNext }) => `${screen}/${colorScheme}=${gapToNext}`).join(" ")}`);
  await page.emulateMedia({ colorScheme: null });
}
