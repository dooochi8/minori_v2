import assert from "node:assert/strict";
import test from "node:test";

import { sleep } from "../../../scripts/sleep.mjs";
import { ChatRunTrial } from "../dist/transport/chat-run/trial.js";
import { fakeReply } from "../dist/transport/chat-run/fake-provider.js";
import { QUERY_BUDGET_PER_INVOCATION } from "./helpers/count-queries.mjs";
import { createDurableStorage } from "./helpers/fake-durable-storage.mjs";

const SECONDS = 1;
const TICK_MS = 250;
const TICKS_TO_FINISH = 12;
const RUNNING = new Set(["preparing", "writing"]);
const FREE_PLAN_CPU_MS = 10;
const ACTIONS = ["tick", "poll", "start", "interrupt"];

const settle = async () => { for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

function slowDatabase() {
  let calls = 0;
  return {
    prepare: () => ({
      first: () => (calls += 1) % 25 === 10 ? sleep(TICK_MS) : Promise.resolve({ reachable: 1 }),
    }),
  };
}

function createHost(t, database, vars = {}) {
  const durable = createDurableStorage();
  let connection;
  let instance;
  let running;
  const boot = () => {
    connection = durable.connect();
    instance = new ChatRunTrial({ storage: connection.storage }, { DB: database, CF_VERSION_METADATA: { id: "version-a" }, ...vars });
    running = undefined;
  };
  const deliverAlarm = async () => {
    if (running !== undefined || durable.alarm() === null || durable.alarm() > Date.now()) return;
    durable.clearAlarm();
    const alarm = instance.alarm().catch((error) => assert.equal(error.message, "STALE_INSTANCE")).then(() => { if (running === alarm) running = undefined; });
    running = alarm;
    await settle();
  };
  const request = async (init, search = "?cursor=0") => (await instance.fetch(new Request(`https://trial/${search}`, init))).json();
  boot();
  return {
    durable,
    poll: (search) => request({}, search),
    start: (cpuLoad = false) => request({ method: "PUT", body: JSON.stringify({ seconds: SECONDS, cpu_load: cpuLoad }) }),
    deliverAlarm,
    async tick() {
      t.mock.timers.tick(TICK_MS);
      await settle();
      await deliverAlarm();
    },
    async interrupt() {
      const alarmWasRunning = running !== undefined;
      connection.disconnect();
      boot();
      if (alarmWasRunning && durable.alarm() === null) await connection.storage.setAlarm(Date.now());
    },
  };
}

function* sequences(length) {
  for (let index = 0; index < ACTIONS.length ** length; index += 1) {
    yield Array.from({ length }, (_, position) => ACTIONS[Math.floor(index / ACTIONS.length ** position) % ACTIONS.length]);
  }
}

test("始める・待つ・取りに来る・途中で落ちるの6手の総当たりで、送信は1回までで、必ず終わり、終わり方はあとから変わらない", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-29T00:00:00.000Z") });
  const endings = new Map();
  for (const actions of sequences(6)) {
    const label = actions.join(" → ");
    const host = createHost(t, slowDatabase());
    await host.start();
    await host.deliverAlarm();
    let closed;
    for (const action of [...actions, ...Array.from({ length: TICKS_TO_FINISH }, () => "tick"), "poll"]) {
      await host[action]();
      if (action !== "poll") continue;
      const { status, trial, text } = await host.poll();
      assert.ok(trial.provider_sends <= 1, label);
      assert.ok(fakeReply(SECONDS).startsWith(text), label);
      if (closed !== undefined) assert.equal(status, closed, label);
      if (!RUNNING.has(status)) closed = status;
    }
    const last = await host.poll();
    assert.ok(["succeeded", "unknown"].includes(last.status), `${label}: ${last.status}`);
    if (last.status === "unknown") assert.ok(actions.includes("interrupt"), label);
    if (last.status === "succeeded") assert.equal(last.trial.provider_sends, 1, label);
    endings.set(last.status, (endings.get(last.status) ?? 0) + 1);
  }
  t.diagnostic(`${ACTIONS.length ** 6} 通り: ${JSON.stringify(Object.fromEntries(endings))}`);
  assert.ok(endings.get("unknown") > 0 && endings.get("succeeded") > 0);
});

test("途中で落ちたあとアラームが動き直さなくても、取りに来た回が結果不明で閉じる", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const host = createHost(t, slowDatabase());
  await host.start();
  await host.deliverAlarm();
  for (let tick = 0; tick < 4; tick += 1) await host.tick();
  assert.equal((await host.poll()).status, "writing");
  await host.interrupt();
  const { status, trial } = await host.poll();
  assert.deepEqual([status, trial.provider_sends], ["unknown", 1]);
});

test("送る前に DB が使えないと失敗で閉じて送らず、送ったあとに使えなくなると結果不明で閉じ、どちらも実際に呼んだ回数と書けた長さを残す", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  for (const [failAt, ending, sends, written] of [[1, "failed", 0, 0], [36, "unknown", 1, fakeReply(SECONDS).length]]) {
    let calls = 0;
    const host = createHost(t, { prepare: () => ({ first: async () => { calls += 1; if (calls === failAt) throw new Error("D1_ERROR"); } }) });
    await host.start();
    await host.deliverAlarm();
    for (let tick = 0; tick < TICKS_TO_FINISH; tick += 1) await host.tick();
    const { status, text, trial } = await host.poll();
    assert.deepEqual([status, text, trial.provider_sends], [ending, "", sends]);
    assert.deepEqual([trial.database_calls, trial.written_length], [failAt, written]);
    assert.equal(calls, failAt);
  }
});

async function finishedHost(t, cpuLoad) {
  let queries = 0;
  const host = createHost(t, { prepare: () => ({ first: async () => { queries += 1; } }) });
  const before = process.threadCpuUsage();
  await host.start(cpuLoad);
  await host.deliverAlarm();
  for (let tick = 0; tick < TICKS_TO_FINISH; tick += 1) await host.tick();
  const { user } = process.threadCpuUsage(before);
  return { host, cpuMs: user / 1_000, queries, ...await host.poll() };
}

test("CPU の負荷は無料プランの上限の10ミリ秒をはっきり超え、呼んだと報告する DB の回数は実際の回数と同じ", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const [light, loaded] = [await finishedHost(t, false), await finishedHost(t, true)];
  assert.ok(loaded.cpuMs > light.cpuMs + 2 * FREE_PLAN_CPU_MS, `負荷なし ${light.cpuMs}ms、負荷あり ${loaded.cpuMs}ms`);
  for (const { status, trial, queries } of [light, loaded]) {
    assert.equal(status, "succeeded");
    assert.deepEqual([trial.database_calls, queries], [QUERY_BUDGET_PER_INVOCATION, QUERY_BUDGET_PER_INVOCATION]);
  }
});

test("メンテナンス中は送らずに失敗で閉じ、使えない位置からは続きを返さない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const closed = createHost(t, slowDatabase(), { MAINTENANCE_MODE: "on" });
  await closed.start();
  await closed.deliverAlarm();
  for (let tick = 0; tick < TICKS_TO_FINISH; tick += 1) await closed.tick();
  const { status, trial } = await closed.poll();
  assert.deepEqual([status, trial.provider_sends], ["failed", 0]);

  const { host } = await finishedHost(t, false);
  assert.equal((await host.poll("?cursor=9999")).code, "CHAT_RUN_CURSOR_UNUSABLE");
});

test("終わって1時間たつと記録も文章も消え、同じ番号で始め直しても前の文章は出ない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const { host } = await finishedHost(t, false);
  t.mock.timers.tick(60 * 60 * 1_000);
  await host.deliverAlarm();
  assert.equal(host.durable.size(), 0);
  assert.equal((await host.poll()).code, "CHAT_RUN_TRIAL_NOT_FOUND");
  await assert.doesNotReject(new ChatRunTrial({ storage: host.durable.connect().storage }, {}).alarm());
  await host.start();
  const { status, text } = await host.poll();
  assert.deepEqual([status, text], ["preparing", ""]);
});
