import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { RECORDING_OVERHEAD, createRecorder, recordingRequested, retakeEstimateMs, retakeFailures } from "../scripts/drive-recording.mjs";

const failures = (count, durationMs = 40_000) => Array.from({ length: count }, (_, index) => ({ name: `s${index + 1}`, status: "failed", directory: `/e/d${index + 1}`, durationMs }));

test("撮り直すのは失敗したシナリオだけで、上限の本数までにする", async () => {
  const retaken = [];
  const results = [{ name: "ok", status: "passed", directory: "/e/ok" }, ...failures(4)];
  const outcome = await retakeFailures(results, { startedAt: 0, now: () => 0, limit: 3, log: () => undefined, retake: async (failed) => { retaken.push(failed.directory); return "passed"; } });
  assert.deepEqual(retaken, ["/e/d1", "/e/d2", "/e/d3"]);
  assert.deepEqual(outcome, [{ name: "s1", status: "passed" }, { name: "s2", status: "passed" }, { name: "s3", status: "passed" }]);
});

test("撮り直しの目安（失敗した実行の所要時間 × 撮影の上乗せ）が枠に収まらなければ省き、理由を出す", async () => {
  const logs = [];
  let clock = 0;
  const outcome = await retakeFailures(failures(3), {
    startedAt: 0,
    now: () => clock,
    budgetMs: 120_000,
    log: (line) => logs.push(line),
    retake: async () => { clock += 60_000; return "failed"; },
  });
  assert.deepEqual(outcome, [{ name: "s1", status: "failed" }, { name: "s2", status: "failed" }], "経過 0 と 60 では目安 50 を足しても 120 に収まり、経過 120 では収まらない");
  assert.equal(retakeEstimateMs({ durationMs: 40_000 }), Math.ceil(40_000 * RECORDING_OVERHEAD));
  assert.deepEqual(logs.filter((line) => line.startsWith("撮り直しを省く")), ["撮り直しを省く: s3（目安 50 秒の撮り直しが、suite の開始から 120 秒の枠に収まらない）"]);
});

test("開始から経った時間が同じでも、長いシナリオだけを省く", async () => {
  const results = [{ name: "long", status: "failed", directory: "/e/long", durationMs: 100 }, { name: "short", status: "failed", directory: "/e/short", durationMs: 10 }];
  const retaken = [];
  await retakeFailures(results, { startedAt: 0, now: () => 50, budgetMs: 100, log: () => undefined, retake: async (failed) => { retaken.push(failed.name); return "passed"; } });
  assert.deepEqual(retaken, ["short"]);
});

test("撮り直しが例外を投げても残りを続け、判定に使う結果は変えない", async () => {
  const logs = [];
  const results = failures(2);
  const before = structuredClone(results);
  const outcome = await retakeFailures(results, {
    startedAt: 0,
    now: () => 0,
    log: (line) => logs.push(line),
    retake: async (failed) => { if (failed.name === "s1") throw new Error("browser crashed"); return "passed"; },
  });
  assert.deepEqual(outcome, [{ name: "s1", status: "error" }, { name: "s2", status: "passed" }]);
  assert.ok(logs.includes("撮り直しに失敗: s1（browser crashed）"));
  assert.deepEqual(results, before);
});

test("--record は真偽のフラグとしてだけ受け付け、値を渡されたら理由を示して止まる", () => {
  assert.equal(recordingRequested(undefined), false);
  assert.equal(recordingRequested(true), true);
  assert.throws(() => recordingRequested("auth-consent"), /--record は値を取らない（「auth-consent」/u);
  assert.throws(() => recordingRequested("true"), /--record は値を取らない/u);
});

function fakeContext(videoPaths) {
  const listeners = [];
  const calls = [];
  return {
    calls,
    on: (event, listener) => { if (event === "page") listeners.push(listener); },
    open: () => { for (const videoPath of videoPaths) for (const listener of listeners) listener({ video: () => ({ path: async () => videoPath }) }); },
    tracing: {
      start: async (options) => { calls.push(["tracing.start", options]); },
      stop: async ({ path: tracePath }) => { calls.push(["tracing.stop"]); await writeFile(tracePath, "trace"); },
    },
    close: async () => { calls.push(["close"]); },
  };
}

test("撮るときは trace を止めてから context を閉じ、開いたページごとの動画に名前を付ける", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "drive-recording-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sources = ["a.webm", "b.webm"].map((file) => path.join(directory, file));
  for (const source of sources) await writeFile(source, "video");
  const recorder = createRecorder({ record: true, directory, viewport: { width: 320, height: 640 } });
  assert.deepEqual(recorder.contextOptions, { recordVideo: { dir: directory, size: { width: 320, height: 640 } } });
  const context = fakeContext(sources);
  await recorder.start(context);
  context.open();
  assert.deepEqual(await recorder.finish(context), { trace: "trace.zip", videos: ["video.webm", "video-2.webm"] });
  assert.deepEqual(context.calls, [["tracing.start", { screenshots: true, snapshots: true }], ["tracing.stop"], ["close"]]);
  assert.deepEqual((await readdir(directory)).sort(), ["trace.zip", "video-2.webm", "video.webm"]);
});

test("撮らないときは context を閉じるだけで、記録を null にする", async () => {
  const recorder = createRecorder({ record: false, directory: "/unused", viewport: { width: 1, height: 1 } });
  assert.deepEqual(recorder.contextOptions, {});
  const context = fakeContext([]);
  await recorder.start(context);
  assert.equal(await recorder.finish(context), null);
  assert.deepEqual(context.calls, [["close"]]);
});

test("trace の保存に失敗したら記録を返さず、例外を呼び出し元へ渡す", async () => {
  const recorder = createRecorder({ record: true, directory: "/unused", viewport: { width: 1, height: 1 } });
  const context = fakeContext([]);
  context.tracing.stop = async () => { throw new Error("Target closed"); };
  await recorder.start(context);
  await assert.rejects(recorder.finish(context), /Target closed/u);
});
