export const feature = "auth";
export const screens = ["invitation", "home"];

const WIDTHS = Object.freeze([390, 320, 1280]);

const ENTRIES = Object.freeze([
  { screen: "invitation", path: "/invitation/verify-only-invalid", heading: "園への招待があります" },
  { screen: "home", path: "/", heading: "毎日のことばを、安心して育てる。" },
]);

const LINKS = Object.freeze(["ログイン", "アカウントを作成"]);

function measure(locator) {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { top: Math.round(box.top), height: Math.round(box.height) };
  });
}

function sizeProblems(where, sizes) {
  const [login, register] = sizes;
  const problems = [];
  if (login.height !== register.height) problems.push(`${where}: 高さが違う（ログイン ${login.height}px / アカウントを作成 ${register.height}px）`);
  if (login.top === register.top) return problems;
  if (register.top < login.top + login.height) problems.push(`${where}: 同じ行で上端がずれている（${login.top}px / ${register.top}px）`);
  return problems;
}

export default async function sessionEntryActions({ page, step, expect }) {
  const problems = [];
  for (const entry of ENTRIES) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(entry.path);
      await page.getByRole("heading", { name: entry.heading }).waitFor();
      const sizes = [];
      for (const name of LINKS) sizes.push(await measure(page.getByRole("link", { name, exact: true })));
      problems.push(...sizeProblems(`${entry.screen} 幅${width}px`, sizes));
      const [login, register] = sizes;
      await step(`${entry.path} を幅${width}pxで開く → ログイン ${login.height}px・アカウントを作成 ${register.height}px`, { screen: entry.screen, fullPage: false });
    }
  }
  expect(problems.length === 0, problems.join(" / "));
}
