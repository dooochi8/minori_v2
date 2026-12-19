import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cssRules, declarations } from "./helpers/css-rules.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const appDirectory = path.join(root, "apps/client/app/");
const inventory = await readFile(path.join(root, "docs/motion.md"), "utf8");
const MOTION_DECLARATIONS = new Set(["animation", "animation-name", "animation-timing-function", "transition", "transition-property", "transition-timing-function"]);
const DURATION = /var\((--motion-[\w-]+|--launch-intro-[\w-]+)\)|(?<![\w.-])\d+(?:\.\d+)?m?s\b/gu;
const EASING = /var\((--ease-[\w-]+)\)|cubic-bezier\([^)]*\)|\b(?:linear|ease-in-out|ease-out|ease-in)\b/gu;
const RAW_DURATION_ALLOWED = new Set(["launch-intro/launch-intro.css", "styles.css .session-spinner"]);

function inventoryRows() {
  return inventory.split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| 画面 |"))
    .map((line) => line.slice(1, -1).split(" | ").map((cell) => cell.trim()))
    .map(([screen, trigger, implementation, duration, easing, reduce]) => {
      const code = [...implementation.matchAll(/`([^`]+)`/gu)].map((match) => match[1]);
      return { screen, trigger, file: code[0], target: code[1], duration, easing, reduce, line: `${code[0]} ${code[1]}` };
    });
}

function matches(value, pattern) {
  return [...new Set([...value.matchAll(pattern)].map((match) => match[1] ?? match[0]))];
}

async function animatedRules() {
  const files = (await readdir(appDirectory, { recursive: true })).filter((file) => file.endsWith(".css")).sort();
  const rules = [];
  for (const file of files) {
    for (const rule of cssRules(await readFile(path.join(appDirectory, file), "utf8"))) {
      if (rule.conditions.length > 0) continue;
      const motion = declarations(rule.body).filter(([property]) => property.startsWith("animation") || property.startsWith("transition"));
      if (!motion.some(([property, value]) => MOTION_DECLARATIONS.has(property) && !/^none\b/u.test(value))) continue;
      const values = motion.map(([, value]) => value).join(" ; ");
      rules.push({ file, selector: rule.selectors[0], key: `${file} ${rule.selectors[0]}`, durations: matches(values, DURATION), easings: matches(values, EASING) });
    }
  }
  return rules;
}

async function motionTokenUsers() {
  const files = (await readdir(appDirectory, { recursive: true })).filter((file) => /\.tsx?$/u.test(file) && file !== "motion-tokens.ts").sort();
  const users = new Map();
  for (const file of files) {
    const source = await readFile(path.join(appDirectory, file), "utf8");
    const imported = /import \{([^}]*)\} from "(?:\.\.?\/)+motion-tokens(?:\.js)?";/u.exec(source);
    if (imported) users.set(file, imported[1].split(",").map((name) => name.trim()).filter(Boolean));
  }
  return users;
}

const rows = inventoryRows();
const cssRows = rows.filter((row) => row.target !== "motion");
const jsRows = rows.filter((row) => row.target === "motion");

test("動きの一覧の各行は、画面・操作・実装・時間・イージング・reduce のときを埋めている", () => {
  assert.ok(rows.length > 0);
  for (const row of rows) {
    for (const [name, value] of Object.entries({ 画面: row.screen, 操作: row.trigger, 時間: row.duration, イージング: row.easing, reduce: row.reduce })) {
      assert.ok(value && value.length > 0, `${row.line}: 「${name}」が空`);
    }
    assert.ok(row.file && row.target, `${row.screen} ${row.trigger}: 実装の列に \`ファイル\` \`セレクタ\` がない`);
  }
  assert.equal(new Set(rows.map((row) => row.line)).size, rows.length, "同じ実装の行が2つある");
});

test("CSS の動きはすべて一覧にあり、一覧の CSS の行はすべて実装にある", async () => {
  const actual = (await animatedRules()).map((rule) => rule.key).sort();
  const documented = cssRows.map((row) => row.line).sort();
  assert.deepEqual(actual.filter((key) => !documented.includes(key)), [], "一覧にない CSS の動き");
  assert.deepEqual(documented.filter((key) => !actual.includes(key)), [], "実装にない一覧の行");
});

test("一覧の時間とイージングは、CSS に書いた値と食い違わない", async () => {
  for (const rule of await animatedRules()) {
    const row = cssRows.find((candidate) => candidate.line === rule.key);
    for (const duration of rule.durations) assert.ok(row.duration.includes(duration), `${rule.key}: 時間の列に ${duration} がない（一覧: ${row.duration}）`);
    for (const easing of rule.easings) assert.ok(row.easing.includes(easing), `${rule.key}: イージングの列に ${easing} がない（一覧: ${row.easing}）`);
  }
});

test("トークンでない時間を使うのは、起動演出とセッション確認の輪だけ", async () => {
  const raw = (await animatedRules()).filter((rule) => rule.durations.some((duration) => !duration.startsWith("--")));
  assert.ok(raw.length > 0);
  for (const rule of raw) assert.ok(RAW_DURATION_ALLOWED.has(rule.file) || RAW_DURATION_ALLOWED.has(rule.key), `${rule.key} がトークンでない時間 ${rule.durations.join(", ")} を使う`);
});

test("motion（JS）の動きはすべて一覧にあり、一覧の時間とイージングを import している", async () => {
  const users = await motionTokenUsers();
  assert.deepEqual([...users.keys()].sort(), jsRows.map((row) => row.file).sort());
  for (const row of jsRows) {
    const names = users.get(row.file);
    const duration = row.duration.replaceAll("`", "");
    const easing = row.easing.replaceAll("`", "");
    assert.ok(names.includes(duration), `${row.file}: ${duration} を import していない（${names.join(", ")}）`);
    assert.ok(names.includes(easing), `${row.file}: ${easing} を import していない（${names.join(", ")}）`);
  }
});

test("ホームのどの App のカードからでも、作成画面の見出しへつながる名前が付く", async () => {
  const { AI_APPS } = await import("../apps/client/dist/types/app/app-shell-model.js");
  const css = await readFile(path.join(appDirectory, "screen-transition.css"), "utf8");
  const named = cssRules(css).find((rule) => declarations(rule.body).some(([property, value]) => property === "view-transition-name" && value === "compose-hero"));
  assert.ok(named, "compose-hero の名前を付ける規則がない");
  const sources = named.selectors.map((selector) => /\[data-screen-source="([\w-]+)"\] \.ai-app-card--([\w-]+)$/u.exec(selector)).filter(Boolean);
  for (const [, source, card] of sources) assert.equal(source, card);
  assert.deepEqual(sources.map(([, source]) => source).sort(), AI_APPS.map((app) => app.id).sort());
  assert.ok(named.selectors.some((selector) => selector.endsWith(" .compose-heading")), "作成画面の見出しに名前が付かない");
});
