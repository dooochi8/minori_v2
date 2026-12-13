import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { GardenSelector } = await import("../apps/client/dist/types/app/garden-selector.js");

const SAKURA = { id: "org-sakura", name: "さくら園", role: "owner" };
const MOMIJI = { id: "org-momiji", name: "もみじ園", role: "member" };

function render(state) {
  return renderToStaticMarkup(createElement(GardenSelector, { state, onSelect: () => {}, onRetry: () => {} }));
}

test("園が1つなら、見出しも切替もない1行で園名と役割だけを出す", () => {
  const html = render({ kind: "ready", gardens: [SAKURA], selectedGardenId: SAKURA.id });
  assert.match(html, /garden-panel--compact/u);
  assert.match(html, /aria-label="所属する園"/u);
  assert.match(html, /<span class="garden-panel__label">表示中の園<\/span>/u);
  assert.match(html, /<strong>さくら園<\/strong>/u);
  assert.match(html, /<span>園長（管理者）<\/span>/u);
  assert.doesNotMatch(html, /aria-live/u);
  assert.doesNotMatch(html, /園を選択してください/u);
  assert.doesNotMatch(html, /<select/u);
  assert.doesNotMatch(html, /<h2/u);
  assert.doesNotMatch(html, /YOUR GARDEN/u);
});

test("園が複数なら、これまでどおり見出しつきのカードで切り替えられる", () => {
  const html = render({ kind: "ready", gardens: [SAKURA, MOMIJI], selectedGardenId: MOMIJI.id });
  assert.doesNotMatch(html, /garden-panel--compact/u);
  assert.match(html, /<h2 id="garden-panel-title">所属する園<\/h2>/u);
  assert.match(html, /利用する園を選択/u);
  assert.match(html, /<option value="org-sakura">さくら園<\/option>/u);
  assert.match(html, /<option value="org-momiji" selected="">もみじ園<\/option>/u);
  assert.match(html, /<span>職員<\/span>/u);
});

test("園が複数で未選択なら、役割を出さずに選択を促す", () => {
  const html = render({ kind: "ready", gardens: [SAKURA, MOMIJI], selectedGardenId: "" });
  assert.match(html, /<strong>園を選択してください<\/strong>/u);
  assert.doesNotMatch(html, /職員|園長（管理者）|副管理者/u);
});

test("読み込み中は、園の数が分かる前なので1行で出す", () => {
  const html = render({ kind: "loading" });
  assert.match(html, /garden-panel--compact/u);
  assert.match(html, /role="status"/u);
  assert.match(html, /園情報を確認しています…/u);
});

test("所属なし・取得失敗・未接続は、説明と操作を読めるカードのまま出す", () => {
  for (const [state, text] of [
    [{ kind: "empty" }, /現在所属している園はありません/u],
    [{ kind: "failed", message: "園情報を取得できませんでした。" }, /もう一度確認する/u],
    [{ kind: "unconnected" }, /園情報の接続準備中です/u],
  ]) {
    const html = render(state);
    assert.doesNotMatch(html, /garden-panel--compact/u, state.kind);
    assert.match(html, text, state.kind);
  }
});
