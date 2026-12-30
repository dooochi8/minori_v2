import assert from "node:assert/strict";
import test from "node:test";

import { DRIVE_SECONDS, REMEASURE_RUNS, estimateSeconds, parseShard, partitionScenarios, updatedDurations } from "../scripts/drive-shards.mjs";
import { listScenarioNames } from "../scripts/verify-app.mjs";

test("--shard は「番号/総数」だけを受け付け、省略なら分けない", () => {
  assert.equal(parseShard(undefined), null);
  assert.deepEqual(parseShard("2/3"), { index: 2, total: 3 });
  for (const value of ["1", "a/b", "1/2/3", "/2", "", true]) {
    assert.throws(() => parseShard(value), /--shard は「番号\/総数」で書く/u, String(value));
  }
  for (const value of ["0/2", "3/2", "1/0"]) {
    assert.throws(() => parseShard(value), /--shard は 1 ≦ 番号 ≦ 総数にする/u, value);
  }
});

test("所要時間の表にないシナリオは、表の中央値で見積もる", () => {
  const seconds = { a: 10, b: 30, c: 20, d: 40 };
  assert.deepEqual(estimateSeconds(["b", "new"], seconds), new Map([["b", 30], ["new", 25]]));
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
  const longest = Math.max(...estimateSeconds(names).values());
  for (const total of [1, 2, 3]) {
    const shards = partitionScenarios(names, total);
    assert.deepEqual(shards.flatMap((shard) => shard.names).sort(), [...names].sort(), `${total} 組`);
    const loads = shards.map((shard) => shard.seconds);
    assert.ok(Math.max(...loads) - Math.min(...loads) <= longest, `${total} 組: ${loads.join(" / ")}`);
    assert.deepEqual(partitionScenarios([...names].reverse(), total), shards, "並びが違っても同じ組になる");
  }
});

test("所要時間の表は今あるシナリオをすべて持ち、今あるものだけを持ち、秒は正の整数", async () => {
  const names = new Set(await listScenarioNames());
  assert.deepEqual([...names].filter((name) => DRIVE_SECONDS[name] === undefined), [], "所要時間の表にないシナリオがある。シナリオを回した run で node scripts/verify-app.mjs durations --run-id <run> --out scripts/drive-durations.json を実行して足す");
  for (const [name, seconds] of Object.entries(DRIVE_SECONDS)) {
    assert.ok(names.has(name), `${name} はもうないシナリオ。scripts/drive-durations.json から消す`);
    assert.ok(Number.isInteger(seconds) && seconds > 0, `${name}: ${seconds}`);
  }
});

test("組の数がシナリオより多いと、余った組は空になる", () => {
  assert.deepEqual(partitionScenarios(["a"], 3, { a: 1 }), [{ names: ["a"], seconds: 1 }, { names: [], seconds: 0 }, { names: [], seconds: 0 }]);
});

const measured = (scenario, durationMs, extra = {}) => ({ scenario, durationMs, status: "passed", retakeOf: null, ...extra });

test("表の更新は、表にないシナリオを成功した判定の実行の秒で足し、撮り直し・失敗・--axe 付き・消えたシナリオを使わない", () => {
  const results = [
    measured("a", 12_400),
    measured("b", 90_000, { status: "failed" }),
    measured("c", 70_000, { retakeOf: "x" }),
    measured("gone", 5_000),
    measured("d", 200),
    measured("e", null),
    measured("f", 80_000, { axe: { version: "4.14.1" } }),
  ];
  assert.deepEqual(updatedDurations(["a", "b", "c", "d", "e", "f", "new"], results, { e: 9, gone: 3 }), {
    table: { a: 12, d: 1, e: 9 },
    unlisted: ["b", "c", "f", "new"],
    kept: [],
  });
});

test("表にあるシナリオの秒は、決めた回数以上測ったときだけ中央値で置き換え、速い1回の値を混ぜない", () => {
  const runs = [30_000, 9_000, 12_000, 10_000].map((durationMs) => measured("a", durationMs));
  const updatedFrom = (count) => updatedDurations(["a"], runs.slice(0, count), { a: 50 });
  assert.deepEqual(updatedFrom(REMEASURE_RUNS - 1), { table: { a: 50 }, unlisted: [], kept: [{ name: "a", runs: REMEASURE_RUNS - 1 }] });
  assert.deepEqual(updatedFrom(REMEASURE_RUNS), { table: { a: 12 }, unlisted: [], kept: [] });
  assert.deepEqual(updatedFrom(REMEASURE_RUNS + 1), { table: { a: 11 }, unlisted: [], kept: [] });
});
