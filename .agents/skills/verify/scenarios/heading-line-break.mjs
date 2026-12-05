import { readFile } from "node:fs/promises";
import path from "node:path";

import { smokeTargets } from "./screens-smoke.mjs";

export const feature = "screens";
export const screens = [];

export const WIDTHS = Object.freeze([1280, 768, 320]);

const SIGNED_OUT_PATHS = Object.freeze(["/login", "/register", "/verify-email", "/legal/terms", "/legal/privacy"]);
const PHRASE_UNSUPPORTED = "h1, h2, h3 { word-break: normal !important; }";
const LINE_START_FORBIDDEN = "ー、。，．・：；？！ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ」』）〕］｝〉》";
const PUNCTUATION = /[、。，．・：；？！「」『』（）〔〕［］｛｝〈〉《》\s]/gu;

function measureHeadingLines() {
  return [...document.querySelectorAll("h1, h2, h3")]
    .filter((heading) => heading.getClientRects().length > 0)
    .map((heading) => {
      const lines = [];
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        let offset = 0;
        for (const character of node.textContent ?? "") {
          range.setStart(node, offset);
          offset += character.length;
          range.setEnd(node, offset);
          const rect = range.getClientRects()[0];
          if (!rect || rect.width === 0) continue;
          const last = lines.at(-1);
          if (last && Math.abs(last.top - rect.top) < rect.height / 2) last.text += character;
          else lines.push({ top: rect.top, text: character });
        }
      }
      return { lines: lines.map((line) => line.text) };
    });
}

export function lineBreakProblems(headings) {
  const problems = [];
  for (const { lines } of headings) {
    if (lines.length < 2) continue;
    const shown = lines.join("／");
    for (const line of lines) {
      const letters = [...line.replace(PUNCTUATION, "")];
      if (letters.length <= 1) problems.push(`「${shown}」: 1文字だけの行「${line}」`);
      if (LINE_START_FORBIDDEN.includes(line[0])) problems.push(`「${shown}」: 行頭に「${line[0]}」`);
    }
  }
  return problems;
}

async function collect(page, screenId, width, problems) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  for (const problem of lineBreakProblems(await page.evaluate(measureHeadingLines))) problems.push(`${width}px ${screenId}: ${problem}`);
  await page.addStyleTag({ content: PHRASE_UNSUPPORTED });
  for (const problem of lineBreakProblems(await page.evaluate(measureHeadingLines))) problems.push(`${width}px ${screenId}（文節指定なし）: ${problem}`);
}

export default async function headingLineBreak({ page, step, login, account, options, expect }) {
  const map = JSON.parse(await readFile(path.join(process.cwd(), "docs/harness/feature-map.json"), "utf8"));
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  const problems = [];

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    for (const target of SIGNED_OUT_PATHS) {
      await page.goto(target);
      await collect(page, target, width, problems);
      if (target === "/login" || target === "/register") await step(`${target} の見出しを ${width}px で開く`, { screen: target.slice(1), fullPage: false });
    }
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    for (const screen of smokeTargets(map)) {
      await page.goto(screen.path);
      await collect(page, screen.id, width, problems);
    }
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await step(`home の見出しを ${width}px で開く`, { screen: "home", fullPage: false });
  }

  expect(problems.length === 0, `見出しの折り返しで孤立した文字や禁則がある:\n${problems.join("\n")}`);
}
