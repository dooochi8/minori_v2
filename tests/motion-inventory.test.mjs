import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cssRules, declarations } from "./helpers/css-rules.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const appDirectory = path.join(root, "apps/client/app/");
const inventory = await readFile(path.join(root, "docs/motion.md"), "utf8");
const COLUMNS = ["画面", "操作・きっかけ", "実装", "時間", "イージング", "reduce のとき"];
const MOTION_DECLARATIONS = new Set(["animation", "animation-name", "animation-timing-function", "transition", "transition-property", "transition-timing-function"]);
const CSS_DURATION = /var\((--motion-[\w-]+|--launch-intro-[\w-]+)\)|(?<![\w.-])\d+(?:\.\d+)?m?s\b/gu;
const CSS_EASING = /var\((--ease-[\w-]+)\)|cubic-bezier\([^)]*\)|\b(?:linear|ease-in-out|ease-out|ease-in)\b/gu;
const DOC_DURATION = /(--motion-[\w-]+|--launch-intro-[\w-]+)|(?<![\w.-])\d+(?:\.\d+)?m?s\b/gu;
const DOC_EASING = /(--ease-[\w-]+)|cubic-bezier\([^)]*\)|\b(?:linear|ease-in-out|ease-out|ease-in)\b/gu;
const JS_DURATION = /^MOTION_\w+_SECONDS$/u;
const JS_EASING = /^EASE_\w+$/u;
const RAW_VALUES_ALLOWED = new Set(["launch-intro/launch-intro.css", "styles.css .session-spinner"]);

function found(value, pattern) {
  return [...new Set([...value.matchAll(pattern)].map((match) => match[1] ?? match[0]))].sort();
}

function inventoryRows() {
  const lines = inventory.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith(`| ${COLUMNS[0]} |`));
  return lines.map((line) => {
    const cells = line.slice(1, -1).split(" | ").map((cell) => cell.trim());
    assert.equal(cells.length, COLUMNS.length, `列の数が ${COLUMNS.length} でない行: ${line}`);
    const [screen, trigger, implementation, duration, easing, reduce] = cells;
    const [file, ...selectors] = [...implementation.matchAll(/`([^`]+)`/gu)].map((match) => match[1]);
    const kind = file?.endsWith(".css") ? "css" : "js";
    return { screen, trigger, file, selectors, kind, duration, easing, reduce, key: [file, selectors.join(", ")].filter(Boolean).join(" ") };
  });
}

async function sheets() {
  const files = (await readdir(appDirectory, { recursive: true })).filter((file) => file.endsWith(".css")).sort();
  return Promise.all(files.map(async (file) => ({ file, rules: cssRules(await readFile(path.join(appDirectory, file), "utf8")) })));
}

function motionDeclarations(rule) {
  return declarations(rule.body).filter(([property]) => property.startsWith("animation") || property.startsWith("transition"));
}

async function animatedRules() {
  return (await sheets()).flatMap(({ file, rules }) => rules
    .filter((rule) => rule.conditions.length === 0)
    .filter((rule) => motionDeclarations(rule).some(([property, value]) => MOTION_DECLARATIONS.has(property) && !/^none\b/u.test(value)))
    .map((rule) => {
      const values = motionDeclarations(rule).map(([, value]) => value).join(" ; ");
      return { file, key: `${file} ${rule.selectors.join(", ")}`, durations: found(values, CSS_DURATION), easings: found(values, CSS_EASING) };
    }));
}

async function motionTokenUsers() {
  const files = (await readdir(appDirectory, { recursive: true })).filter((file) => /\.tsx?$/u.test(file) && file !== "motion-tokens.ts").sort();
  const users = new Map();
  for (const file of files) {
    const source = await readFile(path.join(appDirectory, file), "utf8");
    const imported = /import \{([^}]*)\} from "(?:\.\.?\/)+motion-tokens(?:\.js)?";/u.exec(source);
    const usesMotion = /from "(?:motion\/react|madeofjelly)"/u.test(source);
    if (imported || usesMotion) users.set(file, (imported?.[1] ?? "").split(",").map((name) => name.trim()).filter(Boolean).sort());
  }
  return users;
}

const rows = inventoryRows();
const cssRows = rows.filter((row) => row.kind === "css");
const jsRows = rows.filter((row) => row.kind === "js");

test("動きの一覧の各行は6列で、画面・操作・実装・時間・イージング・reduce のときを埋めている", () => {
  assert.ok(rows.length > 0);
  for (const row of rows) {
    for (const [name, value] of Object.entries({ 画面: row.screen, 操作: row.trigger, 時間: row.duration, イージング: row.easing, reduce: row.reduce })) {
      assert.ok(value && value.length > 0, `${row.key}: 「${name}」が空`);
    }
    assert.ok(row.file, `${row.screen} ${row.trigger}: 実装の列にファイルがない`);
    if (row.kind === "css") assert.ok(row.selectors.length > 0, `${row.key}: CSS の行にセレクタがない`);
    else assert.equal(row.selectors.length, 0, `${row.key}: JS の行はファイルだけを書く`);
  }
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length, "同じ実装の行が2つある");
});

test("CSS の動きはすべて一覧にあり、一覧の CSS の行はすべて実装にある（セレクタは規則のすべてを並べる）", async () => {
  const actual = (await animatedRules()).map((rule) => rule.key).sort();
  const documented = cssRows.map((row) => row.key).sort();
  assert.deepEqual(actual.filter((key) => !documented.includes(key)), [], "一覧にない CSS の動き");
  assert.deepEqual(documented.filter((key) => !actual.includes(key)), [], "実装にない一覧の行");
});

test("一覧の時間とイージングは、CSS に書いた値と過不足なく一致する", async () => {
  for (const rule of await animatedRules()) {
    const row = cssRows.find((candidate) => candidate.key === rule.key);
    assert.deepEqual(found(row.duration, DOC_DURATION), rule.durations, `${rule.key}: 時間の列（${row.duration}）が CSS と違う`);
    assert.deepEqual(found(row.easing, DOC_EASING), rule.easings, `${rule.key}: イージングの列（${row.easing}）が CSS と違う`);
  }
});

test("トークンでない時間とイージングを使うのは、起動演出とセッション確認の輪だけ（reduce などの条件付きの規則も含む）", async () => {
  const raw = (await sheets()).flatMap(({ file, rules }) => rules
    .filter((rule) => !rule.conditions.some((condition) => condition.startsWith("@keyframes ")))
    .flatMap((rule) => rule.selectors.map((selector) => {
      const values = motionDeclarations(rule).map(([, value]) => value).join(" ; ");
      const literal = [...found(values, CSS_DURATION), ...found(values, CSS_EASING)].filter((value) => !value.startsWith("--") && !/^0m?s$/u.test(value));
      return { file, key: `${file} ${selector}`, literal };
    })))
    .filter(({ literal }) => literal.length > 0);
  assert.ok(raw.length > 0);
  for (const { file, key, literal } of raw) {
    assert.ok(RAW_VALUES_ALLOWED.has(file) || RAW_VALUES_ALLOWED.has(key), `${key} がトークンでない値 ${literal.join(", ")} を使う`);
  }
});

test("motion と madeofjelly（JS）で動かすファイルはすべて一覧にあり、一覧の時間とイージングだけを import している", async () => {
  const users = await motionTokenUsers();
  assert.deepEqual([...users.keys()].sort(), [...new Set(jsRows.map((row) => row.file))].sort());
  for (const [file, imported] of users) {
    const documented = jsRows.filter((row) => row.file === file);
    const durations = documented.flatMap((row) => row.duration.replaceAll("`", "").split(/[、\s]+/u)).filter((name) => JS_DURATION.test(name));
    const easings = documented.flatMap((row) => row.easing.replaceAll("`", "").split(/[、\s]+/u)).filter((name) => JS_EASING.test(name));
    assert.deepEqual([...new Set([...durations, ...easings])].sort(), imported.filter((name) => JS_DURATION.test(name) || JS_EASING.test(name)), `${file}: 一覧の時間・イージングと import が違う`);
  }
});
