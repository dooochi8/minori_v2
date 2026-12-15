import { readFile } from "node:fs/promises";
import path from "node:path";

export const feature = "screens";
export const screens = [];

export function smokeTargets(map) {
  return map.screens.filter((screen) => !/[:*]/u.test(screen.path));
}

export default async function screensSmoke({ page, run, step, login, signedInHome, account, options, expect, expectNoProblems }) {
  const map = JSON.parse(await readFile(path.join(process.cwd(), "docs/harness/feature-map.json"), "utf8"));
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  for (const screen of smokeTargets(map)) {
    await page.goto(screen.path);
    await page.waitForLoadState("networkidle");
    const title = await page.title();
    expectNoProblems(`機能マップと実画面のタイトル: ${screen.id}`, title === screen.title ? [] : [`title ${title} ≠ ${screen.title}`]);
    await step(`${screen.id} を直接開く`, { screen: screen.id });
  }
  expect(run.runId.length > 0, "run が必要");
}
