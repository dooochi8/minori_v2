import assert from "node:assert/strict";
import test from "node:test";

import { OPENABLE_APPS } from "../apps/client/dist/types/app/app-shell-model.js";
import { generationBlockCopy } from "../apps/client/dist/types/app/generation-block/copy.js";
import { homeAiStatus } from "../apps/client/dist/types/app/home-ai-status.js";
import { COST_REACHED_NOTES, STOP_LINE_BELOW_ONE_IMAGE_NOTE } from "../apps/client/dist/types/app/usage/cost-lines-copy.js";
import { COST_STOPPED_SEARCH_FEATURE_IDS, ORGANIZATION_COST_STOPPED_MESSAGE } from "../packages/contracts/dist/index.js";

const IMAGE_ONLY_COPY = /(?<!検索しない)文章のAppは使えます|ぬりえとイラストを止めます|画像を止めています/u;

const warningNotice = homeAiStatus(
  OPENABLE_APPS,
  { kind: "ready", available: new Set(OPENABLE_APPS.map(({ id }) => id)) },
  { kind: "ready", selectedGardenId: "garden-1", gardens: [{ id: "garden-1", name: "検証園", slug: "kensho", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: "warning", stoppedFeatureIds: [], stopLineBelowOneImage: false } }] },
).notice;

function copyThatIgnoresSearchApps(openAppIds, copies) {
  return openAppIds.some((id) => COST_STOPPED_SEARCH_FEATURE_IDS.includes(id)) ? Object.keys(copies).filter((name) => IMAGE_ONLY_COPY.test(JSON.stringify(copies[name]))) : [];
}

test("検索する文章のAppを開けたら、止めるのは画像だけという文を画面に残さない", () => {
  const copies = { generationBlockCopy, COST_REACHED_NOTES, STOP_LINE_BELOW_ONE_IMAGE_NOTE, ORGANIZATION_COST_STOPPED_MESSAGE, warningNotice };
  assert.deepEqual(copyThatIgnoresSearchApps(OPENABLE_APPS.map(({ id }) => id), copies), [], "絵本ソムリエも月の停止額で止まる。文を、検索する文章のAppを含む言い方に直す（HIRANO-843）");
});

test("上の検査は、検索する文章のAppを開けた状態と、画像だけを止めるという文の組で落ちる", () => {
  const copies = { stale: { body: "文章のAppは使えます。" }, fixed: { body: "検索しない文章のAppは使えます。" } };
  assert.deepEqual(copyThatIgnoresSearchApps(["mail", "ehon"], copies), ["stale"]);
  assert.deepEqual(copyThatIgnoresSearchApps(["mail", "nurie"], copies), []);
});
