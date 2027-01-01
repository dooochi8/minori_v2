import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { TEXT_FEATURE_IDS } from "../packages/contracts/dist/index.js";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { ComposeLeaveDialog } = await import("../apps/client/dist/types/app/compose-leave-guard.js");
const { imageLeaveDialogCopy } = await import("../apps/client/dist/types/app/image-generation/copy.js");
const { gekiLeaveDialogCopy } = await import("../apps/client/dist/types/app/geki-compose/copy.js");
const { textLeaveDialogCopy } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
const { seisakuCompose } = await import("../apps/client/dist/types/app/seisaku-compose/definition.js");
const { kotobaCompose } = await import("../apps/client/dist/types/app/kotoba-compose/definition.js");
const { otayoriCompose } = await import("../apps/client/dist/types/app/otayori-compose/definition.js");
const { denwaCompose } = await import("../apps/client/dist/types/app/denwa-compose/definition.js");
const { hiyariCompose } = await import("../apps/client/dist/types/app/hiyari-compose/definition.js");
const { asobiCompose } = await import("../apps/client/dist/types/app/asobi-compose/definition.js");
const { hattatsuCompose } = await import("../apps/client/dist/types/app/hattatsu-compose/definition.js");
const { ehonCompose } = await import("../apps/client/dist/types/app/ehon-compose/definition.js");
const { yourokuLeaveDialogCopy } = await import("../apps/client/dist/types/app/youroku-compose/navigation-guard.js");
const { mailLeaveDialogCopy } = await import("../apps/client/dist/types/app/mail-compose/navigation-guard.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const UNSAVED_IMAGE_INPUT = "自動保存はされません。";
const EDITOR_LEAD = "この編集画面から移動すると";

const dialogs = [
  {
    name: "メール返信",
    copy: mailLeaveDialogCopy,
    prefix: "mail",
    lead: EDITOR_LEAD,
    discarded: "入力材料と生成前の手動編集、保存が完了していない変更",
    after: "生成後の下書きは、保存完了を確認してから移動してください。",
    lockedNotice: "下書きの処理が完了してから移動できます。",
  },
  { name: "イラスト", copy: imageLeaveDialogCopy.illust, prefix: "illust", lead: EDITOR_LEAD, discarded: "入力した内容と画風", after: UNSAVED_IMAGE_INPUT, lockedNotice: null },
  { name: "ぬりえ", copy: imageLeaveDialogCopy.nurie, prefix: "nurie", lead: EDITOR_LEAD, discarded: "入力したテーマと対象年齢", after: UNSAVED_IMAGE_INPUT, lockedNotice: null },
  {
    name: "劇脚本",
    copy: gekiLeaveDialogCopy,
    prefix: "geki",
    lead: "この画面から移動すると",
    discarded: "入力した条件と台本の未保存の編集",
    after: "生成後の台本の下書きは、保存済みと表示された内容まで残り、実行結果から開き直せます。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "製作レシピ",
    copy: textLeaveDialogCopy(seisakuCompose),
    prefix: "seisaku",
    lead: EDITOR_LEAD,
    discarded: "入力した素材・年齢・季節と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "モンテ流言葉変換",
    copy: textLeaveDialogCopy(kotobaCompose),
    prefix: "kotoba",
    lead: EDITOR_LEAD,
    discarded: "入力した言葉や状況・年齢と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "お便り",
    copy: textLeaveDialogCopy(otayoriCompose),
    prefix: "otayori",
    lead: EDITOR_LEAD,
    discarded: "入力したお便りの材料と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "保護者電話対応",
    copy: textLeaveDialogCopy(denwaCompose),
    prefix: "denwa",
    lead: EDITOR_LEAD,
    discarded: "入力した電話の内容と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "ヒヤリハット報告",
    copy: textLeaveDialogCopy(hiyariCompose),
    prefix: "hiyari",
    lead: EDITOR_LEAD,
    discarded: "入力した出来事と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "保育あそび提案",
    copy: textLeaveDialogCopy(asobiCompose),
    prefix: "asobi",
    lead: EDITOR_LEAD,
    discarded: "入力した遊びの条件と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "発達特性サポート",
    copy: textLeaveDialogCopy(hattatsuCompose),
    prefix: "hattatsu",
    lead: EDITOR_LEAD,
    discarded: "入力した場面と未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "絵本ソムリエ",
    copy: ehonCompose.leaveDialog,
    prefix: "ehon",
    lead: "この画面から移動すると",
    discarded: "入力した絵本の条件と下書きの未保存の編集",
    after: "生成後の下書きは、保存済みと表示された内容まで残り、実行結果から開き直せます。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  },
  {
    name: "指導要録",
    copy: yourokuLeaveDialogCopy,
    prefix: "youroku",
    lead: EDITOR_LEAD,
    discarded: "入力した学年・今年のエピソード・前年度記録と、保存前の編集",
    after: "生成後の保存済み下書きは実行結果から開き直せます。保存が終わっているか確認してください。",
    lockedNotice: "保存などの操作が終わるまで移動をお待ちください。",
  },
];

test("すべての作成画面の離脱確認の文を、ここで確かめる", () => {
  assert.deepEqual(dialogs.map(({ prefix }) => prefix).sort(), ["illust", "nurie", ...TEXT_FEATURE_IDS].sort());
});

const render = ({ copy, lockedNotice }, destination, locked) => renderToStaticMarkup(createElement(ComposeLeaveDialog, {
  ...copy, ...(lockedNotice === null ? {} : { locked }), destination, onStay: () => undefined, onLeave: () => undefined,
}));

const expectedDialog = ({ prefix, discarded, after }, lead, discardLabel, lockedNotice) =>
  `<dialog class="compose-dialog" aria-labelledby="${prefix}-leave-title" aria-describedby="${prefix}-leave-description" style="opacity:1;transform:none">`
  + `<h2 id="${prefix}-leave-title">入力内容を破棄しますか？</h2>`
  + `<p id="${prefix}-leave-description">${lead}、${discarded}が失われます。${after}</p>`
  + (lockedNotice === null ? "" : `<p role="status">${lockedNotice}</p>`)
  + `<div class="compose-dialog__actions">`
  + `<button class="compose-dialog__stay" type="button">編集を続ける</button>`
  + `<button class="compose-dialog__discard" type="button"${lockedNotice === null ? "" : " disabled=\"\""}>${discardLabel}</button>`
  + "</div></dialog>";

for (const dialog of dialogs) {
  test(`${dialog.name}の離脱確認は、画面の移動と園の切替で、共通のクラスと、画面ごとの id・文言を出す`, () => {
    assert.equal(render(dialog, "navigation", false), expectedDialog(dialog, dialog.lead, "破棄して移動", null));
    assert.equal(render(dialog, "garden", false), expectedDialog(dialog, "園を切り替えると", "破棄して園を切り替える", null));
  });

  if (dialog.lockedNotice !== null) {
    test(`${dialog.name}の離脱確認は、操作中だけ待つよう知らせて破棄のボタンを押せなくする`, () => {
      assert.equal(render(dialog, "navigation", true), expectedDialog(dialog, dialog.lead, "破棄して移動", dialog.lockedNotice));
      assert.equal(render(dialog, "garden", true), expectedDialog(dialog, "園を切り替えると", "破棄して園を切り替える", dialog.lockedNotice));
    });
  }
}

test("離脱確認は、行き先がないときは何も描かない", () => {
  for (const dialog of dialogs) assert.equal(render(dialog, null, false), "");
});
