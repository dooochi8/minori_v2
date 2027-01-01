export const feature = "auth";
export const screens = ["invitation", "home"];

const WIDTHS = Object.freeze([390, 320, 1280]);

const ENTRIES = Object.freeze([
  { screen: "invitation", path: "/invitation/verify-only-invalid", heading: "園への招待があります", alert: "招待リンクを確認できません。最新の招待メールのリンクを開き直してください。" },
  { screen: "home", path: "/", heading: "毎日のことばを、安心して育てる。", alert: null },
]);

function measure(page, name) {
  return page.getByRole("link", { name, exact: true }).evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { top: Math.round(box.top), height: Math.round(box.height) };
  });
}

function sizeProblems(where, { login, register, sameRow }) {
  const problems = [];
  if (login.height !== register.height) problems.push(`${where}: 高さが違う（ログイン ${login.height}px / アカウントを作成 ${register.height}px）`);
  if (sameRow && login.top !== register.top) problems.push(`${where}: 同じ行で上端がずれている（${login.top}px / ${register.top}px）`);
  return problems;
}

export default async function sessionEntryActions({ page, step, expect }) {
  const problems = [];
  for (const entry of ENTRIES) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(entry.path);
      await page.getByRole("heading", { level: 1, name: entry.heading }).waitFor();
      if (entry.alert) await page.getByRole("alert").filter({ hasText: entry.alert }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const login = await measure(page, "ログイン");
      const register = await measure(page, "アカウントを作成");
      const sameRow = register.top < login.top + login.height;
      problems.push(...sizeProblems(`${entry.screen} 幅${width}px`, { login, register, sameRow }));
      await step(`${entry.path} を幅${width}pxで開く → ${sameRow ? "同じ行" : "折り返し"}、ログイン ${login.height}px・アカウントを作成 ${register.height}px`, { screen: entry.screen, fullPage: false });
    }
  }
  expect(problems.length === 0, problems.join(" / "));
}
