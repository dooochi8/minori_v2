import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cssRules, declarations } from "./helpers/css-rules.mjs";

const appDirectory = fileURLToPath(new URL("../apps/client/app/", import.meta.url));
const REDUCE = "@media (prefers-reduced-motion: reduce)";
const KEYFRAMES = "@keyframes ";
const MOVING = /^(?:transform|translate|scale|rotate)$/u;
const ANIMATED_SURFACES = [
  ["motion.css", ".app-main"],
  ["motion.css", "dialog[open]"],
  ["motion.css", "dialog[open]::backdrop"],
  ["parts.css", ".skeleton::after"],
  ["ai-results/results.css", ".ai-results-history"],
  ["ai-results/results.css", ".ai-results-history--swapped"],
  ["parts.css", ".chip[data-tone=\"busy\"]::before"],
  ["shared-form/styles.css", ".text-draft-editor-frame"],
  ["generation-progress.css", ".generation-progress__label::after"],
  ["compose-screen.css", ".compose-layout__result > :not(.text-draft-editor-frame)"],
  ["compose-screen.css", ".compose-layout__result .text-draft-editor > :where(h2, p:not([role]), fieldset, .text-draft-editor__field, .text-draft-editor__actions)"],
  ["compose-screen.css", ".compose-layout__result .text-result__section"],
  ["compose-screen.css", ".compose-privacy-hints"],
  ["check-mark.css", ".check-mark[data-drawn] .check-mark__stroke"],
  ["usage/styles.css", ".usage-ring__value"],
  ["invitations/styles.css", ".management-row[data-arrived]"],
  ["invitations/styles.css", ".management-row[data-arrived]::after"],
  ["compose-dialog.css", ".compose-dialog[data-closing]::backdrop"],
  ["screen-transition.css", "::view-transition-old(root)"],
  ["screen-transition.css", "::view-transition-new(root)"],
  ["passing-status.css", ".passing-status"],
];

const files = (await readdir(appDirectory, { recursive: true })).filter((file) => file.endsWith(".css")).sort();
const sheets = await Promise.all(files.map(async (file) => ({ file, rules: cssRules(await readFile(path.join(appDirectory, file), "utf8")) })));

const isKeyframe = (rule) => rule.conditions.some((condition) => condition.startsWith(KEYFRAMES));
const motionSheet = sheets.find(({ file }) => file === "motion.css");

function motionKeyframes() {
  const frames = new Map();
  for (const rule of motionSheet.rules.filter(isKeyframe)) {
    const name = rule.conditions.find((condition) => condition.startsWith(KEYFRAMES)).slice(KEYFRAMES.length);
    frames.set(name, [...(frames.get(name) ?? []), ...declarations(rule.body).map(([property]) => property)]);
  }
  return frames;
}

function animationName(rule) {
  const values = new Map(declarations(rule.body));
  return (values.get("animation-name") ?? values.get("animation"))?.split(/[\s,]+/u)[0];
}

function stops(rule) {
  const values = new Map(declarations(rule.body));
  return values.get("animation") === "none" || values.get("animation-name") === "none" || values.get("content") === "none";
}

function motionUses() {
  const frames = motionKeyframes();
  return sheets.flatMap(({ file, rules }) => rules
    .filter((rule) => !isKeyframe(rule) && frames.has(animationName(rule)))
    .flatMap((rule) => rule.selectors.map((selector) => ({ file, selector, rule, name: animationName(rule) }))));
}

test("motion.css のキーフレームを使うのは、決めた場所だけ", () => {
  const surfaces = motionUses().filter(({ rule }) => rule.conditions.length === 0).map(({ file, selector }) => [file, selector]);
  assert.deepEqual(surfaces.sort(), [...ANIMATED_SURFACES].sort());
});

test("キーフレームは transform と opacity だけを動かす", () => {
  const frames = motionKeyframes();
  assert.ok(frames.size > 0);
  for (const [name, properties] of frames) {
    for (const property of properties) assert.ok(["transform", "opacity"].includes(property), `${name}: ${property}`);
    assert.ok(properties.includes("opacity"), `${name} が透明度を変えない`);
  }
});

test("reduced-motion のとき、位置や大きさを動かす要素は、後に書いた規則で透明度だけの動きに替わるか止まる", () => {
  const frames = motionKeyframes();
  const moves = (name) => (frames.get(name) ?? []).some((property) => MOVING.test(property));
  const uses = motionUses();
  const moving = uses.filter(({ rule, name }) => rule.conditions.length === 0 && moves(name));
  assert.ok(moving.length > 0);
  for (const { file, selector, rule } of moving) {
    const override = sheets.find((sheet) => sheet.file === file).rules
      .filter((candidate) => candidate.selectors.includes(selector) && candidate.conditions.includes(REDUCE) && (stops(candidate) || frames.has(animationName(candidate))))
      .map((candidate) => ({ rule: candidate, name: stops(candidate) ? "none" : animationName(candidate) }))[0];
    assert.ok(override, `${file} ${selector} に reduced-motion の上書きがない`);
    assert.ok(override.rule.order > rule.order, `${file} ${selector} の reduced-motion の上書きが元の規則より前にあり、効かない`);
    assert.equal(moves(override.name), false, `${file} ${selector} が reduced-motion でも動く`);
  }
});

test("動きの時間とイージングはトークンだけで指定する", () => {
  for (const { file, selector, rule } of motionUses()) {
    for (const [property, value] of declarations(rule.body)) {
      if (!property.startsWith("animation")) continue;
      const literal = value.replace(/var\([^)]*\)/gu, "");
      assert.doesNotMatch(literal, /\d(?:ms|s)\b|cubic-bezier|steps\(|\b(?:ease|ease-in|ease-out|ease-in-out|linear)\b/u, `${file} ${selector} の ${property} に生の値がある: ${value}`);
    }
  }
});

test("操作の動きの時間のトークンは上限 300ms を超えず、待ちを表すスケルトンの光だけ 1.4 秒で、--ease-out を持つ", () => {
  const root = motionSheet.rules.find(({ selectors, conditions }) => selectors.includes(":root") && conditions.length === 0);
  assert.ok(root, "motion.css に :root がない");
  const tokens = declarations(root.body).filter(([property]) => property.startsWith("--motion-") && property !== "--motion-shimmer");
  assert.deepEqual(tokens.map(([property]) => property).sort(), ["--motion-base", "--motion-close", "--motion-fast", "--motion-slow", "--motion-stagger", "--motion-toggle"]);
  assert.equal(new Map(declarations(root.body)).get("--motion-shimmer"), "1.4s");
  for (const [property, value] of tokens) {
    const milliseconds = Number(/^(\d+)ms$/u.exec(value)?.[1]);
    assert.ok(milliseconds > 0 && milliseconds <= 300, `${property}: ${value}`);
  }
  assert.ok(new Map(declarations(root.body)).has("--ease-out"));
});

test("motion（JS）の動きに渡す時間とイージングは、motion.css のトークンと同じ値", async () => {
  const { EASE_OUT, MOTION_BASE_SECONDS, MOTION_CLOSE_SECONDS, MOTION_SLOW_SECONDS } = await import("../apps/client/dist/types/app/motion-tokens.js");
  const root = new Map(declarations(motionSheet.rules.find((rule) => rule.selectors.includes(":root")).body));
  assert.equal(`${MOTION_BASE_SECONDS * 1000}ms`, root.get("--motion-base"));
  assert.equal(`${MOTION_CLOSE_SECONDS * 1000}ms`, root.get("--motion-close"));
  assert.equal(`${MOTION_SLOW_SECONDS * 1000}ms`, root.get("--motion-slow"));
  assert.equal(`cubic-bezier(${EASE_OUT.join(", ")})`, root.get("--ease-out"));
});

test("2段階認証の入力欄の揺れは、トークンの時間で動き、reduce では後の規則で止まる", () => {
  const { rules } = sheets.find(({ file }) => file === "two-factor/styles.css");
  const frames = new Map(rules.filter(isKeyframe).map((rule) => [rule.conditions.find((condition) => condition.startsWith(KEYFRAMES)).slice(KEYFRAMES.length), declarations(rule.body).map(([property]) => property)]));
  assert.deepEqual([...new Set(frames.keys())].sort(), ["two-factor-shake-even", "two-factor-shake-odd"]);
  for (const properties of frames.values()) assert.ok(properties.length > 0 && properties.every((property) => property === "transform"));
  const shaking = rules.filter((rule) => !isKeyframe(rule) && rule.conditions.length === 0 && frames.has(animationName(rule)));
  assert.deepEqual(shaking.flatMap((rule) => rule.selectors).sort(), [".two-factor-code[data-rejected=\"odd\"]", ".two-factor-code[data-rejected]"]);
  for (const rule of shaking) {
    for (const [property, value] of declarations(rule.body).filter(([name]) => name.startsWith("animation"))) {
      assert.doesNotMatch(value.replace(/var\([^)]*\)/gu, ""), /\d(?:ms|s)\b|cubic-bezier|\b(?:ease|linear)\b/u, `${property}: ${value}`);
    }
    for (const selector of rule.selectors) {
      const override = rules.find((candidate) => candidate.selectors.includes(selector) && candidate.conditions.includes(REDUCE) && stops(candidate));
      assert.ok(override && override.order > rule.order, `${selector} に reduce の停止がない`);
    }
  }
});
