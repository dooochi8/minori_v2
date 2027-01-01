import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { describe } from "node:test";

import { UNREADABLE_PREFIX } from "../scripts/cli-input.mjs";
import { parseReplies } from "../scripts/core6-eval/manual-trial/fake.mjs";
import { repositoryRoot } from "../scripts/silent-none-fallback.mjs";
import { parseResult } from "../scripts/verify-app.mjs";

const DATASET = path.join(repositoryRoot, "tests/fixtures/core6-eval/synthetic.json");
const brief = JSON.parse(await readFile(path.join(repositoryRoot, ".agents/skills/handoff-brief/example.json"), "utf8"));

const NOT_RECORDS = [null, [], [{}], "文字列", 1, true];
const withBrief = (change) => ({ ...brief, ...change });
const emptyPacket = (cases) => ({ schema_version: 1, cases });

const CLIS = {
  "handoff-brief": {
    argv: (file) => ["scripts/handoff-brief.mjs", file],
    status: 1,
    wrong: [
      ...NOT_RECORDS.map((value) => [value, "「項目: 値」の表にする"]),
      [withBrief({ issue: ["HIRANO-1"] }), "issue: HIRANO-123 の形で書く"],
      [withBrief({ serial: "yes" }), "serial: true か false"],
      ...[null, [], "stacked", { strategy: "stacked", base: ["x"] }, { strategy: "stacked", base: "" }].map((pr) => [withBrief({ pr }), "pr: 積み重ねるときだけ"]),
      ...[null, "HIRANO-5", { issue: 5, paths: ["a"] }, { issue: ["HIRANO-5"], paths: ["a"] }, [null]].map((parallelWith) => [withBrief({ parallelWith }), "parallelWith: issue と paths"]),
    ],
  },
  "fuzz-release triage": {
    argv: (file) => ["scripts/fuzz-release.mjs", "triage", file],
    status: 2,
    wrong: [
      ...NOT_RECORDS.map((value) => [value, "origin と findings を持つ表にする"]),
      [{ findings: { length: 1 } }, "findings: 反例を1つ以上書く"],
      [{ findings: [null] }, "origin: 起点の gate-* タグ"],
    ],
  },
  "core6-eval の dataset.json": {
    argv: (file, out) => ["scripts/core6-eval/cli.mjs", "inspect", file, "--out", out],
    status: 1,
    wrong: [
      ...NOT_RECORDS.map((value) => [value, "不正な評価記録: dataset keys"]),
      [{ cases: null }, "不正な評価記録: dataset keys"],
    ],
  },
  "core6-eval の review.json": {
    argv: (file, out) => ["scripts/core6-eval/cli.mjs", "score", DATASET, file, "--out", out],
    status: 1,
    wrong: [
      ...NOT_RECORDS.map((value) => [value, "不正な評価記録: review cases"]),
      [emptyPacket([null]), "不正な評価記録: review candidates"],
      [emptyPacket([{ feature_id: "知らない機能", candidates: [{}] }]), "不正な評価記録: review feature_id"],
      [emptyPacket([{ feature_id: "mail", candidates: [null] }]), "不正な評価記録: review candidate"],
      [emptyPacket([]), "不正な評価記録: 比較対象・seed・入力が異なる採点票"],
    ],
  },
};

describe("JSON として読めても形の違う入力は、理由を1行で示して失敗する", () => {
  for (const [name, { argv, status, wrong }] of Object.entries(CLIS)) {
    test(name, async (t) => {
      const directory = await mkdtemp(path.join(tmpdir(), "misshapen-json-"));
      t.after(() => rm(directory, { recursive: true, force: true }));
      const file = path.join(directory, "input.json");
      for (const [value, reason] of wrong) {
        const content = JSON.stringify(value);
        await writeFile(file, content);
        const result = spawnSync(process.execPath, argv(file, path.join(directory, "out")), { cwd: repositoryRoot, encoding: "utf8" });
        assert.equal(result.status, status, `${content}\n${result.stderr}`);
        assert.ok(result.stderr.includes(reason), `${content}\n${result.stderr}`);
        assert.doesNotMatch(result.stderr, /^\s+at |TypeError/mu, `${content}\n${result.stderr}`);
        assert.equal(result.stdout, "", content);
        if (NOT_RECORDS.includes(value)) assert.ok(result.stderr.includes(`${UNREADABLE_PREFIX}${file}（`), result.stderr);
      }
    });
  }
});

test("App Store の画面写真が読むシナリオの結果は、各行に名前と画像がなければ受け取らない", () => {
  const result = { scenario: "app-store-screenshots", status: "passed", durationMs: 1, steps: [{ name: "home", screenshot: "01.png" }] };
  assert.equal(parseResult(result), result);
  for (const step of [null, "home", {}, { name: "home" }, { name: 1, screenshot: "01.png" }, { name: "home", screenshot: null }]) {
    assert.throws(() => parseResult({ ...result, steps: [...result.steps, step] }), /steps に name・screenshot のない行がある/u, JSON.stringify(step));
  }
});

test("偽の応答は、質問ごとの言葉と画像ごとの文字の表でなければ受け取らない", () => {
  const replies = { words: { q01: ["手順"] }, scans: { p01: "本文", p02: "" } };
  assert.equal(parseReplies(replies), replies);
  for (const wrong of [...NOT_RECORDS, {}, { ...replies, words: [] }, { ...replies, words: { q01: [1] } }]) assert.throws(() => parseReplies(wrong), /words は「質問の id: 言葉の配列」の表にする/u);
  for (const scans of [undefined, null, ["本文"], { p01: 1 }]) assert.throws(() => parseReplies({ ...replies, scans }), /scans は「画像の名前: 読み取った文字」の表にする/u);
});
