import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { cardGrid, collapseProgress, FeatureCarousel, mounted } = await import("../apps/client/dist/types/app/ai-results/feature-carousel.js");

const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([a-z-]+)(?:="([^"]*)")?/gu)].slice(1).map(([, name, value]) => [name, value ?? ""]));

function options(selected) {
  const html = renderToStaticMarkup(createElement(FeatureCarousel, { selected, onSelect: () => undefined }));
  const legend = html.match(/<legend\b[^>]*>([^<]*)<\/legend>/u);
  const items = html.split("<label ").slice(1).map((label) => ({
    input: attributes(label.match(/<input\b[^>]*>/u)[0]),
    name: label.match(/class="feature-carousel__name">([^<]*)</u)[1],
    marked: label.includes("feature-carousel__selected"),
    icon: label.match(/data-icon="([^"]*)"/u)?.[1],
    html: label,
  }));
  return { legend: legend?.[1], items };
}

test("縮み具合は、固定が始まる位置まで0で、縮む距離の分だけ1へ進み、それ以上は1のまま", () => {
  const geometry = { start: 300, distance: 96 };
  assert.equal(collapseProgress(0, geometry), 0);
  assert.equal(collapseProgress(300, geometry), 0);
  assert.equal(collapseProgress(348, geometry), 0.5);
  assert.equal(collapseProgress(396, geometry), 1);
  assert.equal(collapseProgress(2000, geometry), 1);
  assert.equal(collapseProgress(301, { start: 300, distance: 0 }), 1);
  assert.equal(collapseProgress(300, { start: 300, distance: 0 }), 0);
});

test("カードの並びは、App がいくつでも幅に収まり、入る限り少ない段で、段ごとの数をそろえる", () => {
  const gap = 8;
  const cardMinWidth = 52;
  const needed = (columns) => columns * cardMinWidth + (columns - 1) * gap;
  for (let count = 1; count <= 60; count += 1) {
    for (let width = cardMinWidth; width <= 1100; width += 7) {
      const { rows, columns } = cardGrid(count, { width, gap, cardMinWidth });
      const where = `App ${count} 個、幅 ${width}: ${rows} 段 ${columns} 列`;
      assert.ok(needed(columns) <= width, `横にはみ出す: ${where}`);
      assert.ok(rows * columns >= count, `並べきれない: ${where}`);
      assert.ok(rows === 1 || needed(Math.ceil(count / (rows - 1))) > width, `1段減らしても収まる: ${where}`);
      assert.ok((rows - 1) * columns < count, `空の段がある: ${where}`);
      assert.ok((columns - 1) * rows < count, `段ごとの数がそろわない: ${where}`);
    }
  }
  assert.deepEqual(cardGrid(13, { width: 702, gap, cardMinWidth }), { rows: 2, columns: 7 });
  assert.deepEqual(cardGrid(16, { width: 702, gap, cardMinWidth }), { rows: 2, columns: 8 });
  assert.deepEqual(cardGrid(16, { width: 1069, gap, cardMinWidth }), { rows: 1, columns: 16 });
  assert.deepEqual(cardGrid(3, { width: 20, gap, cardMinWidth }), { rows: 3, columns: 1 });
});

test("測る要素が画面にないときは、並べないまま黙って進まず失敗にする", () => {
  const part = {};
  assert.equal(mounted(part), part);
  assert.throws(() => mounted(null), /FEATURE_CAROUSEL_PART_NOT_MOUNTED/u);
});

test("AI App の絞り込みは、すべてと開ける AI App を1つの組の radio で並べ、選んだものだけに印を付ける", () => {
  const all = options(null);
  assert.equal(all.legend, "AI App で絞り込む");
  assert.deepEqual(all.items.map((item) => item.name), ["すべて", "メール返信", "製作レシピ", "ぬりえ", "イラスト", "指導要録", "劇脚本メーカー", "お便り", "保護者電話対応", "ヒヤリハット報告", "保育あそび提案", "発達特性サポート", "絵本ソムリエ", "モンテ流言葉変換"]);
  assert.ok(all.items.every((item) => item.input.type === "radio"));
  assert.equal(new Set(all.items.map((item) => item.input.name)).size, 1);
  assert.deepEqual(all.items.filter((item) => "checked" in item.input).map((item) => item.input.value), ["all"]);
  assert.deepEqual(all.items.filter((item) => item.marked).map((item) => item.input.value), ["all"]);

  const geki = options("geki");
  assert.deepEqual(geki.items.filter((item) => "checked" in item.input).map((item) => item.input.value), ["geki"]);
  assert.deepEqual(geki.items.filter((item) => item.marked).map((item) => item.input.value), ["geki"]);
});

test("絞り込みの丸は App ごとの線のアイコンを出し、記号の文字を出さない", () => {
  const { items } = options(null);
  for (const item of items) {
    assert.equal(item.icon, item.input.value, item.input.value);
    assert.doesNotMatch(item.html, /[✉✂◌◇✦▤☆★◎]/u);
  }
});
