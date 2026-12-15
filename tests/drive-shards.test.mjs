import assert from "node:assert/strict";
import test from "node:test";

import { DRIVE_SECONDS, estimatedSeconds, parseShard, partitionScenarios, scenariosForShard } from "../scripts/drive-shards.mjs";
import { listScenarioNames } from "../scripts/verify-app.mjs";

test("--shard は「番号/総数」だけを受け付け、省略なら分けない", () => {
  assert.equal(parseShard(undefined), null);
  assert.deepEqual(parseShard("2/3"), { index: 2, total: 3 });
  for (const value of ["0/2", "3/2", "1", "a/b", "1/2/3", "/2", true]) {
    assert.throws(() => parseShard(value), /--shard は「番号\/総数」/u, String(value));
  }
});

test("所要時間の表にないシナリオは、表の中央値で見積もる", () => {
  const seconds = { a: 10, b: 30, c: 20, d: 40 };
  assert.equal(estimatedSeconds("b", seconds), 30);
  assert.equal(estimatedSeconds("new", seconds), 25);
});

test("重いシナリオから順に、いちばん軽い組へ入れて均等に分け、組の中は名前順にする", () => {
  const seconds = { a: 100, b: 60, c: 50, d: 40, e: 10 };
  assert.deepEqual(partitionScenarios(Object.keys(seconds), 2, seconds), [
    { names: ["a", "d"], seconds: 140 },
    { names: ["b", "c", "e"], seconds: 120 },
  ]);
});

test("実際のシナリオは、どの総数で分けても漏れも重なりもなく、組ごとの見積もりの差は最長のシナリオ以下", async () => {
  const names = await listScenarioNames();
  const longest = Math.max(...names.map((name) => estimatedSeconds(name)));
  for (const total of [1, 2, 3]) {
    const shards = partitionScenarios(names, total);
    assert.deepEqual(shards.flatMap((shard) => shard.names).sort(), [...names].sort(), `${total} 組`);
    const loads = shards.map((shard) => shard.seconds);
    assert.ok(Math.max(...loads) - Math.min(...loads) <= longest, `${total} 組: ${loads.join(" / ")}`);
    assert.deepEqual(shards.map((_, index) => scenariosForShard(names, { index: index + 1, total })), shards, "同じ入力からは毎回同じ組になる");
  }
});

test("所要時間の表は今あるシナリオだけを持ち、秒は正の整数", async () => {
  const names = new Set(await listScenarioNames());
  for (const [name, seconds] of Object.entries(DRIVE_SECONDS)) {
    assert.ok(names.has(name), `${name} はもうないシナリオ。scripts/drive-durations.json から消す`);
    assert.ok(Number.isInteger(seconds) && seconds > 0, `${name}: ${seconds}`);
  }
});
