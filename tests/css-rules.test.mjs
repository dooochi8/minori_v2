import assert from "node:assert/strict";
import test from "node:test";
import { cssRules } from "./helpers/css-rules.mjs";

test("CSS の読み取りは、:is() の中のカンマで割らず、メディアの中か外かと順序を持つ", () => {
  const rules = cssRules(".x:is(.a, .b):active { transform: scale(0.97); }\n@media (prefers-reduced-motion: reduce) { .x:is(.a, .b):active { transform: none; } }");
  assert.deepEqual(rules.map(({ selectors, order, conditions }) => ({ selectors, order, conditions })), [
    { selectors: [".x:is(.a, .b):active"], order: 0, conditions: [] },
    { selectors: [".x:is(.a, .b):active"], order: 1, conditions: ["@media (prefers-reduced-motion: reduce)"] },
  ]);
});

test("CSS の読み取りは、@import の文を次の規則のセレクタに混ぜない", () => {
  const [rule] = cssRules('@import "./base.css";\n\n.first, .second { color: red; }');
  assert.deepEqual(rule.selectors, [".first", ".second"]);
  assert.equal(rule.body.trim(), "color: red;");
});
