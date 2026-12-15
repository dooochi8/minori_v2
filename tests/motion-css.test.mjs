import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { cssRules } from "./helpers/css-rules.mjs";

const motion = await readFile(new URL("../apps/client/app/motion.css", import.meta.url), "utf8");

const REDUCE = "@media (prefers-reduced-motion: reduce)";

function keyframes(source) {
  return new Map([...source.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?)\}\s*\}/gu)].map((match) => [match[1], match[2]]));
}

function declaration(body, property) {
  return body.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "u"))?.[1].trim();
}

function animationName(body) {
  return declaration(body, "animation-name") ?? declaration(body, "animation")?.split(/\s+/u)[0];
}

const frames = keyframes(motion);
const rules = cssRules(motion).filter(({ selectors }) => !selectors.some((selector) => selector === "from" || selector === "to"));
const moving = rules
  .filter(({ conditions }) => conditions.length === 0)
  .flatMap(({ selectors, body }) => {
    const name = animationName(body);
    return name && /transform\s*:/u.test(frames.get(name) ?? "") ? selectors.map((selector) => ({ selector, name })) : [];
  });

test("motion.css の動きは、すべて定義済みのキーフレームを使う", () => {
  const names = rules.map(({ body }) => animationName(body)).filter(Boolean);
  assert.ok(names.length > 0);
  for (const name of names) assert.ok(frames.has(name), `${name} のキーフレームがない`);
});

test("reduced-motion のとき、位置や大きさを動かす要素は透明度だけの動きに替わる", () => {
  assert.ok(moving.length >= 4, "動きの対象が見つからない");
  const reduced = rules.filter(({ conditions }) => conditions.includes(REDUCE));
  for (const { selector } of moving) {
    const override = reduced.find(({ selectors }) => selectors.includes(selector));
    assert.ok(override, `${selector} に reduced-motion の上書きがない`);
    const name = animationName(override.body);
    assert.ok(frames.has(name), `${selector} の reduced-motion のキーフレーム ${name} がない`);
    assert.doesNotMatch(frames.get(name), /transform\s*:/u, `${selector} が reduced-motion でも動く`);
    assert.match(frames.get(name), /opacity\s*:/u);
  }
});

test("動きの時間とイージングはトークンだけで指定する", () => {
  for (const { selectors, body, conditions } of rules) {
    if (selectors.includes(":root") || conditions.length > 0) continue;
    for (const property of ["animation", "animation-delay"]) {
      const value = declaration(body, property)?.replace(/var\([^)]*\)/gu, "");
      if (!value) continue;
      assert.doesNotMatch(value, /\d(?:ms|s)\b|cubic-bezier|\b(?:ease|linear)\b/u, `${selectors.join(", ")} の ${property} に生の値がある`);
    }
  }
});

test("動きのトークンは日だまりの計画の名前で、UI の上限 300ms を超えない", () => {
  const rootBody = rules.find(({ selectors }) => selectors.includes(":root")).body;
  const tokens = Object.fromEntries([...rootBody.matchAll(/(--motion-[\w-]+):\s*(\d+)ms/gu)].map((match) => [match[1], Number(match[2])]));
  assert.deepEqual(Object.keys(tokens).sort(), ["--motion-base", "--motion-fast", "--motion-slow", "--motion-stagger"]);
  for (const [name, value] of Object.entries(tokens)) assert.ok(value <= 300, `${name} が ${value}ms`);
  assert.equal(declaration(rootBody, "--ease-out"), "cubic-bezier(0.23, 1, 0.32, 1)");
});
