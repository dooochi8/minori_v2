import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { ComposeLeaveDialog } = await import("../apps/client/dist/types/app/compose-leave-guard.js");
const { illustLeaveDialogCopy } = await import("../apps/client/dist/types/app/illust-compose/model.js");
const { nurieLeaveDialogCopy } = await import("../apps/client/dist/types/app/nurie-compose/model.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const render = (copy, destination) => renderToStaticMarkup(createElement(ComposeLeaveDialog, {
  ...copy, destination, onStay: () => undefined, onLeave: () => undefined,
}));

const expectedDialog = (prefix, discarded, lead, discardLabel) =>
  `<dialog class="${prefix}-leave-dialog" aria-labelledby="${prefix}-leave-title" aria-describedby="${prefix}-leave-description">`
  + `<h2 id="${prefix}-leave-title">入力内容を破棄しますか？</h2>`
  + `<p id="${prefix}-leave-description">${lead}、${discarded}が失われます。自動保存はされません。</p>`
  + `<div class="${prefix}-leave-dialog__actions">`
  + `<button class="${prefix}-leave-dialog__stay" type="button">編集を続ける</button>`
  + `<button class="${prefix}-leave-dialog__discard" type="button">${discardLabel}</button>`
  + "</div></dialog>";

for (const [name, copy, prefix, discarded] of [
  ["イラスト", illustLeaveDialogCopy, "illust", "入力した内容と画風"],
  ["ぬりえ", nurieLeaveDialogCopy, "nurie", "入力したテーマと対象年齢"],
]) {
  test(`${name}の離脱確認は、画面の移動と園の切替で、従来どおりのクラス・id・文言を出す`, () => {
    assert.equal(render(copy, "navigation"), expectedDialog(prefix, discarded, "この編集画面から移動すると", "破棄して移動"));
    assert.equal(render(copy, "garden"), expectedDialog(prefix, discarded, "園を切り替えると", "破棄して園を切り替える"));
  });
}
