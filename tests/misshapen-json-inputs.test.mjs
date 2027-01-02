import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { describe } from "node:test";

import { CliInputError, UNREADABLE_PREFIX } from "../scripts/cli-input.mjs";
import { readReplies } from "../scripts/core6-eval/manual-trial/fake.mjs";
import { repositoryRoot } from "../scripts/silent-none-fallback.mjs";

const DATASET = path.join(repositoryRoot, "tests/fixtures/core6-eval/synthetic.json");
const CLIS = {
  "handoff-brief": {
    argv: (file) => ["scripts/handoff-brief.mjs", file],
    status: 1,
    wrong: [[null, "「項目: 値」の表にする"], [[], "「項目: 値」の表にする"], [{ pr: null }, "pr: 積み重ねるときだけ"]],
  },
  "fuzz-release triage": {
    argv: (file) => ["scripts/fuzz-release.mjs", "triage", file],
    status: 2,
    wrong: [[null, "origin と findings を持つ表にする"], [[], "origin と findings を持つ表にする"], [{ findings: [null] }, "origin: 起点の gate-* タグ"]],
  },
  "core6-eval の dataset.json": {
    argv: (file, out) => ["scripts/core6-eval/cli.mjs", "inspect", file, "--out", out],
    status: 1,
    wrong: [[null, "不正な評価記録: dataset keys"], [{ cases: null }, "不正な評価記録: dataset keys"]],
  },
  "core6-eval の review.json": {
    argv: (file, out) => ["scripts/core6-eval/cli.mjs", "score", DATASET, file, "--out", out],
    status: 1,
    wrong: [[null, "不正な評価記録: review cases"], [{ cases: [null] }, "不正な評価記録: review candidates"]],
  },
};

async function inputFile(t, name) {
  const directory = await mkdtemp(path.join(tmpdir(), "misshapen-json-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, file: path.join(directory, name) };
}

describe("JSON として読めても形の違う入力を受けた CLI は、スタックを出さずに理由を示して失敗する", () => {
  for (const [name, { argv, status, wrong }] of Object.entries(CLIS)) {
    test(name, async (t) => {
      const { directory, file } = await inputFile(t, "input.json");
      for (const [value, reason] of wrong) {
        const content = JSON.stringify(value);
        await writeFile(file, content);
        const result = spawnSync(process.execPath, argv(file, path.join(directory, "out")), { cwd: repositoryRoot, encoding: "utf8" });
        assert.equal(result.status, status, `${content}\n${result.stderr}`);
        assert.ok(result.stderr.includes(reason), `${content}\n${result.stderr}`);
        assert.doesNotMatch(result.stderr, /^\s+at |TypeError/mu, content);
        assert.equal(result.stdout, "", content);
        if (value === null) assert.ok(result.stderr.includes(`${UNREADABLE_PREFIX}${file}（`), result.stderr);
      }
    });
  }
});

test("偽の応答は、質問ごとの言葉と画像ごとの文字の表でなければ受け取らない", async (t) => {
  const { directory, file } = await inputFile(t, "fake-replies.json");
  const replies = { words: { q01: ["手順"] }, scans: { p01: "本文", p02: "" } };
  const read = async (value) => {
    await writeFile(file, JSON.stringify(value));
    return readReplies(directory);
  };
  assert.deepEqual(await read(replies), replies);
  const rejected = (reason) => (error) => error instanceof CliInputError && error.message === `${UNREADABLE_PREFIX}${file}（偽の応答）: ${reason}`;
  for (const wrong of [null, [], {}, { ...replies, words: [] }, { ...replies, words: { q01: "手順" } }, { ...replies, words: { q01: [1] } }]) {
    await assert.rejects(read(wrong), rejected("words は「質問の id: 言葉の配列」の表にする"), JSON.stringify(wrong));
  }
  for (const scans of [undefined, null, ["本文"], { p01: 1 }]) {
    await assert.rejects(read({ ...replies, scans }), rejected("scans は「画像の名前: 読み取った文字」の表にする"), JSON.stringify(scans));
  }
});
