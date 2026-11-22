import { readFile } from "node:fs/promises";
import path from "node:path";

import { smokeTargets } from "./screens-smoke.mjs";

export const feature = "screens";
export const screens = [];

export const LAYOUTS = Object.freeze([
  { name: "320px・文字100%", width: 320, height: 640, fontSize: 16 },
  { name: "1280px・文字200%", width: 1280, height: 800, fontSize: 32 },
  { name: "640px・文字200%", width: 640, height: 800, fontSize: 32 },
  { name: "320px・文字200%", width: 320, height: 640, fontSize: 32 },
]);

const STEP_SCREENS = new Set(["home", "members", "mail", "verify-email"]);

export default async function layoutReflow({ page, context, step, login, account, options, expect }) {
  const map = JSON.parse(await readFile(path.join(process.cwd(), "docs/harness/feature-map.json"), "utf8"));
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const browserSettings = await context.newCDPSession(page);
  const overflows = [];
  for (const layout of LAYOUTS) {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await browserSettings.send("Page.setFontSizes", { fontSizes: { standard: layout.fontSize, fixed: Math.round(layout.fontSize * 13 / 16) } });
    for (const screen of smokeTargets(map)) {
      await page.goto(screen.path);
      await page.waitForLoadState("networkidle");
      const measured = await page.evaluate(() => ({
        rootFontSize: getComputedStyle(document.documentElement).fontSize,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(measured.rootFontSize === `${layout.fontSize}px`, `${layout.name} の文字サイズが効いていない: ${measured.rootFontSize}`);
      if (measured.scrollWidth > measured.clientWidth) overflows.push(`${layout.name} ${screen.id}: 幅 ${measured.scrollWidth}px > ${measured.clientWidth}px`);
      if (STEP_SCREENS.has(screen.id)) await step(`${screen.id} を ${layout.name} で開く`, { screen: screen.id, fullPage: false });
    }
  }
  expect(overflows.length === 0, `横にはみ出す画面がある:\n${overflows.join("\n")}`);
}
