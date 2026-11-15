import { readFile } from "node:fs/promises";
import path from "node:path";

export const feature = "screens";
export const screens = [];

export function smokeTargets(map) {
  return map.screens.filter((screen) => !screen.path.includes(":"));
}

export default async function screensSmoke({ page, run, step, login, account, options, expect }) {
  const map = JSON.parse(await readFile(path.join(process.cwd(), "docs/harness/feature-map.json"), "utf8"));
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  const mismatches = [];
  for (const screen of smokeTargets(map)) {
    await page.goto(screen.path);
    await page.waitForLoadState("networkidle");
    const title = await page.title();
    if (screen.title && title !== screen.title) mismatches.push(`${screen.id}: title ${title} ≠ ${screen.title}`);
    await step(`${screen.id} を直接開く`, { screen: screen.id });
  }
  expect(mismatches.length === 0, `機能マップと実画面のタイトルが違う:\n${mismatches.join("\n")}`);
  expect(run.runId.length > 0, "run が必要");
}
