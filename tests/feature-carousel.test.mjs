import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, register } from "node:module";
import test from "node:test";

import { cssRules, declarations } from "./helpers/css-rules.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { collapseProgress, FeatureCarousel, FEATURE_CAROUSEL_COLLAPSE_DISTANCE_PX } = await import("../apps/client/dist/types/app/ai-results/feature-carousel.js");
const css = await readFile(new URL("../apps/client/app/ai-results/feature-carousel.css", import.meta.url), "utf8");

const render = (selected) => renderToStaticMarkup(createElement(FeatureCarousel, { selected, onSelect: () => undefined }));
const radios = (html) => [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/gu)].map(([input]) => input);
const names = (html) => [...html.matchAll(/<span class="feature-carousel__name">([^<]*)<\/span>/gu)].map(([, name]) => name);

test("縮み具合は、固定位置に届くまで0で、届いてから縮む距離の分だけ1へ進み、それ以上は1のまま", () => {
  const distance = FEATURE_CAROUSEL_COLLAPSE_DISTANCE_PX;
  assert.equal(collapseProgress(120, 0), 0);
  assert.equal(collapseProgress(0, 0), 0);
  assert.equal(collapseProgress(-distance / 2, 0), 0.5);
  assert.equal(collapseProgress(-distance, 0), 1);
  assert.equal(collapseProgress(-distance * 5, 0), 1);
  assert.equal(collapseProgress(62 - distance / 4, 62), 0.25);
});

test("AI App の絞り込みは、すべてと6つの AI App を同じ名前の radio で並べ、選んだものだけに印を付ける", () => {
  const all = render(null);
  assert.match(all, /<fieldset class="feature-carousel__band" aria-labelledby="[^"]+"><legend id="[^"]+" class="sr-only">AI App で絞り込む<\/legend>/u);
  assert.deepEqual(names(all), ["すべて", "メール返信", "製作レシピ", "ぬりえ", "イラスト", "指導要録", "劇脚本メーカー"]);
  assert.equal(radios(all).length, 7);
  assert.ok(radios(all).every((input) => input.includes('name="history-feature"')));
  assert.deepEqual(radios(all).filter((input) => input.includes("checked")).map((input) => input.match(/value="([^"]+)"/u)[1]), ["all"]);
  assert.equal([...all.matchAll(/feature-carousel__selected/gu)].length, 1);

  const mail = render("mail");
  assert.deepEqual(radios(mail).filter((input) => input.includes("checked")).map((input) => input.match(/value="([^"]+)"/u)[1]), ["mail"]);
  assert.match(mail, /checked="" value="mail"\/><span class="feature-carousel__mark" aria-hidden="true"><span[^>]*class="feature-carousel__selected"/u);
});

test("丸は縮み切っても44px以上で、reduced-motion では最初から縮んだ形にして空きを残さない", () => {
  const rules = cssRules(css);
  const item = new Map(declarations(rules.find((rule) => rule.selectors.includes(".feature-carousel__item")).body));
  assert.equal(item.get("min-width"), "var(--app-touch-target-min)");
  assert.equal(item.get("min-height"), "var(--app-touch-target-min)");
  const reduced = rules.filter((rule) => rule.conditions.some((condition) => /prefers-reduced-motion: reduce/u.test(condition)) && rule.selectors.includes(".feature-carousel"));
  assert.equal(reduced.length, 1);
  const body = new Map(declarations(reduced[0].body));
  assert.equal(body.get("--collapse"), "1");
  assert.equal(body.get("height"), "auto");
  const sticky = new Map(declarations(rules.find((rule) => rule.selectors.includes(".feature-carousel") && rule.conditions.length === 0).body));
  assert.equal(sticky.get("position"), "sticky");
  assert.equal(sticky.get("top"), "env(safe-area-inset-top, 0px)");
});
