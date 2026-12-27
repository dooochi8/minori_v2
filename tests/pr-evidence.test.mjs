import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (relative) => readFile(path.join(root, relative), "utf8");
const EVIDENCE = ["テスト結果", "操作手順と結果", "スクリーンショット", "状態遷移図"];

function section(markdown, heading, level) {
  const marker = `${"#".repeat(level)} ${heading}\n`;
  const start = markdown.indexOf(marker);
  assert.ok(start >= 0, `見出し「${heading}」がない`);
  const rest = markdown.slice(start + marker.length);
  const next = rest.search(new RegExp(`^#{1,${level}} `, "mu"));
  return next < 0 ? rest : rest.slice(0, next);
}

test("PRテンプレートは検証成果物の4項目を Purpose・Changes のあと、UI changes の前に持つ", async () => {
  const template = await read(".github/PULL_REQUEST_TEMPLATE.md");
  const order = ["## Purpose", "## Changes", "## 検証成果物", "## UI changes", "## Risks and follow-ups"].map((heading) => template.indexOf(`${heading}\n`));
  assert.ok(order.every((index) => index >= 0), String(order));
  assert.deepEqual([...order].sort((left, right) => left - right), order);
  const evidence = section(template, "検証成果物", 2);
  assert.deepEqual([...evidence.matchAll(/^### (.+)$/gmu)].map((match) => match[1]), EVIDENCE);
  assert.match(evidence, /pnpm verify/u);
  assert.match(evidence, /画面ID/u);
  assert.match(evidence, /Mermaid/u);
  assert.match(evidence, /docs\/github\.md の「検証成果物」/u);
  assert.match(template, /動画はGitに入れない/u);
});

test("PRテンプレートの Changes は、指摘の台帳に足した分類キーか「なし」を書く行を持つ", async () => {
  const changes = section(await read(".github/PULL_REQUEST_TEMPLATE.md"), "Changes", 2);
  assert.match(changes, /^- 指摘の台帳（`docs\/harness\/mistakes\.md`）: .*分類キー.*「なし」.*書き直す$/mu);
});

test("GitHub手順の検証成果物はテンプレートと同じ4項目と動画の扱いを定める", async () => {
  const github = await read("docs/github.md");
  const evidence = section(github, "検証成果物", 2);
  for (const item of [...EVIDENCE, "操作動画"]) assert.match(evidence, new RegExp(`^\\| ${item} \\|`, "mu"), item);
  assert.match(evidence, /動画は Git に入れない/u);
  assert.match(evidence, /\.artifacts\//u);
  assert.match(evidence, /harness\/feature-map\.md/u);
  assert.match(evidence, /外部の保存先.*使わない/u);
  const development = await read("docs/development.md");
  assert.match(development, /github\.md#検証成果物/u);
  assert.match(development, /動画ファイルはGitに入れない/u);
});
