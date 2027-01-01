import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { OPENABLE_APPS } from "../apps/client/dist/types/app/app-shell-model.js";
import { COST_STOPPED_SEARCH_FEATURE_IDS } from "../packages/contracts/dist/index.js";
import { extractJapanese } from "../scripts/copy-orphans.mjs";
import { repositoryFiles } from "../scripts/repository-files.mjs";

const root = path.resolve(import.meta.dirname, "..");
const COPY_SOURCES = [":(glob)apps/client/app/**/*.ts", ":(glob)apps/client/app/**/*.tsx", ":(glob)apps/api/src/**/*.ts", ":(glob)packages/*/src/**/*.ts"];
const IMAGE_ONLY_COPY = /(?<!検索しない)文章の(?:Appは使えます|Appは止まりません|作成は止めません)|ぬりえとイラストを止めます|画像を止めています|画像を作れません/u;

const IMAGE_APP_COPY = [
  "apps/client/app/generation-block/copy.ts: 今月は画像を作れません。",
  "apps/client/app/generation-block/copy.ts: いまの額の設定では、画像を作れません。",
  "apps/client/app/home-ai-status.ts: 今月は画像を止めています",
  "apps/client/app/home-ai-status.ts: いまの額の設定では、画像を作れません",
  "apps/client/app/usage/cost-lines-copy.ts: いまの額の設定では、画像を作れません。",
];

const readSources = () => Object.fromEntries(repositoryFiles(root, COPY_SOURCES).map((file) => [file, readFileSync(path.join(root, file), "utf8")]));

function copyThatIgnoresSearchApps(openAppIds, sources) {
  if (!openAppIds.some((id) => COST_STOPPED_SEARCH_FEATURE_IDS.includes(id))) return [];
  return Object.entries(sources).flatMap(([file, source]) => extractJapanese(source, file).filter((text) => IMAGE_ONLY_COPY.test(text)).map((text) => `${file}: ${text}`));
}

test("検索する文章のAppを開けたら、止めるのは画像だけという文を、画像のAppだけに出す文を除いて、画面と API に残さない", () => {
  const sources = readSources();
  assert.ok("apps/client/app/legal/documents.ts" in sources && "packages/contracts/src/cost-lines.ts" in sources, "文を集める場所が変わっている");
  assert.deepEqual(copyThatIgnoresSearchApps(OPENABLE_APPS.map(({ id }) => id), sources).sort(), IMAGE_APP_COPY.toSorted(), "絵本ソムリエも月の停止額で止まる。文を、検索する文章のAppを含む言い方に直す。画像のAppが止まったときだけに出す文なら IMAGE_APP_COPY に足し、なくなった文は外す");
});

test("上の検査は、一覧に書かなくても、どのファイルの文でも、検索する文章のAppを開けた状態で落ちる", () => {
  const sources = {
    "apps/client/app/new-screen.tsx": "export const Note = () => <p>文章のAppは使えます。</p>;",
    "apps/client/app/new-copy.ts": "export const note = (names) => `${names}は作れません。文章のAppは止まりませんが、利用額には含みます。`;",
    "apps/client/app/fixed.ts": "export const note = \"検索しない文章のAppは使えます。\";",
  };
  assert.deepEqual(copyThatIgnoresSearchApps(["mail", "ehon"], sources), [
    "apps/client/app/new-screen.tsx: 文章のAppは使えます。",
    "apps/client/app/new-copy.ts: は作れません。文章のAppは止まりませんが、利用額には含みます。",
  ]);
  assert.deepEqual(copyThatIgnoresSearchApps(["mail", "nurie"], sources), []);
});
