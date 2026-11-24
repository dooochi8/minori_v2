import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const agents = await readFile(new URL("../AGENTS.md", import.meta.url), "utf8");
const doc = await readFile(new URL("../docs/harness/inner-outer-loop.md", import.meta.url), "utf8");

const LABELS = ["inner:working", "inner:review", "inner:blocked"];
const REPORT_KEYS = ["issue", "status", "pr", "head", "verify", "blocked", "next"];

function reportBlock(text) {
  const match = text.match(/```text\n(inner-report v1\n[\s\S]*?)\n```/u);
  assert.ok(match, "inner-report v1 のブロックがない");
  return match[1];
}

test("AGENTS.md と docs の定型コメントは同じ形で、キーが固定の順に並ぶ", () => {
  const fromAgents = reportBlock(agents);
  assert.equal(fromAgents, reportBlock(doc));
  const keys = fromAgents.split("\n").slice(1).map((line) => line.split(":")[0]);
  assert.deepEqual(keys, REPORT_KEYS);
});

test("3つの状態ラベルが AGENTS.md と docs の両方に書かれている", () => {
  for (const label of LABELS) {
    assert.ok(agents.includes(`\`${label}\``), `AGENTS.md に ${label} がない`);
    assert.ok(doc.includes(`\`${label}\``), `docs に ${label} がない`);
  }
});

test("kashira の分岐表に、成功・指摘あり・blocked の3分岐がある", () => {
  for (const branch of ["本人へマージ確認を送る", "同じ `HIRANO-N` で再 fire する", "再 fire しない"]) {
    assert.ok(doc.includes(branch), `分岐「${branch}」がない`);
  }
});
