import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { sleep } from "../../../scripts/sleep.mjs";
import { fakeReply } from "../dist/transport/chat-run/fake-provider.js";
import { startTrialApi, startTrialWorker, trialNamespace, until } from "./helpers/chat-run-trial.mjs";
import { QUERY_BUDGET_PER_INVOCATION } from "./helpers/count-queries.mjs";

const LONG_SECONDS = 35;
const isFinished = ({ status }) => status !== "preparing" && status !== "writing";
const finished = (trial) => until(() => trial.partial(), isFinished);
const elapsedMs = ({ trial }) => Date.parse(trial.finished_at) - Date.parse(trial.started_at);
const trialPath = (id = crypto.randomUUID()) => `/api/v1/ops/chat-run-trials/${id}`;
const plan = (seconds) => ({ seconds, cpu_load: false });

async function readWhileWriting(trial) {
  let received = "";
  const deliveries = [];
  const last = await until(async () => {
    const part = await trial.partial(received.length);
    received += part.text;
    assert.equal(part.next_cursor, received.length);
    if (part.text !== "") deliveries.push(part.status);
    return part;
  }, isFinished, { intervalMs: 1_000 });
  return { received, deliveries, last };
}

async function storedBytes(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return Buffer.concat(await Promise.all(entries.filter((entry) => entry.isFile()).map((entry) => readFile(path.join(entry.parentPath, entry.name)))));
}

test("30秒を超える返事が、取りに来る人がいてもいなくても最後まで届き、書いている間も途中の文章を返し、1回の起動の D1 は50回に収まる", async (t) => {
  const { miniflare } = await startTrialWorker(t);
  const trial = await trialNamespace(miniflare);
  await Promise.all([trial("watched").start(LONG_SECONDS), trial("unattended").start(LONG_SECONDS)]);

  const { received, deliveries, last } = await readWhileWriting(trial("watched"));
  assert.equal(last.status, "succeeded");
  assert.equal(received, fakeReply(LONG_SECONDS));
  assert.ok(elapsedMs(last) > 30_000, `実行は ${elapsedMs(last)}ms`);
  assert.ok(deliveries.filter((status) => status === "writing").length >= 20, `書いている間に届いた回数 ${deliveries.length}`);

  const unattended = await finished(trial("unattended"));
  assert.equal(unattended.status, "succeeded");
  assert.equal(unattended.trial.written_length, fakeReply(LONG_SECONDS).length);
  for (const { trial: result } of [last, unattended]) {
    assert.equal(result.provider_sends, 1);
    assert.equal(result.database_calls, QUERY_BUDGET_PER_INVOCATION);
  }
});

test("同時に何度始めても、終わったあとに始め直しても、事業者への送信は1回", async (t) => {
  const { miniflare } = await startTrialWorker(t);
  const trial = (await trialNamespace(miniflare))("double-start");
  await Promise.all(Array.from({ length: 20 }, () => trial.start(2)));
  await trial.start(1);
  assert.equal((await finished(trial)).trial.provider_sends, 1);
  await trial.start(1);
  const result = await finished(trial);
  assert.equal(result.trial.provider_sends, 1);
  assert.equal(result.trial.seconds, 2, "はじめの指定のまま変わらない");
});

test("書いている途中で実行環境ごと落ちると、動き直したアラームが結果不明で閉じ、送り直さず、文章は保存領域に残らない", async (t) => {
  const resourcePersistencePath = await mkdtemp(path.join(os.tmpdir(), "minori-chat-run-trial-"));
  t.after(() => rm(resourcePersistencePath, { recursive: true, force: true }));
  const before = await startTrialWorker(t, { resourcePersistencePath });
  const writing = (await trialNamespace(before.miniflare))("interrupted");
  await writing.start(30);
  const { text } = await until(() => writing.partial(), (part) => part.text.length > 20);
  await before.miniflare.dispose();

  const stored = await storedBytes(resourcePersistencePath);
  assert.ok(stored.includes("requestedAt"), "保存領域を読めている");
  for (const encoding of ["utf8", "utf16le"]) assert.equal(stored.includes(Buffer.from("つ目の文です", encoding)), false, encoding);

  const after = await startTrialWorker(t, { resourcePersistencePath });
  await sleep(3_000);
  const askedAt = Date.now();
  const result = await (await trialNamespace(after.miniflare))("interrupted").partial(text.length);
  assert.equal(result.status, "unknown");
  assert.equal(result.text, "");
  assert.equal(result.trial.provider_sends, 1);
  assert.ok(Date.parse(result.trial.finished_at) < askedAt - 1_000, "取りに来る前にアラームが閉じている");
});

test("運営者だけが始めて続きを取れ、未ログイン・運営者でない人・知らない送信元には 404 で存在を見せない", async (t) => {
  const { call, signIn } = await startTrialApi(t);
  const [operator, otherOperator, member] = [
    await signIn("trial-operator@example.test", { operator: true }),
    await signIn("trial-other-operator@example.test", { operator: true }),
    await signIn("trial-member@example.test", { operator: false }),
  ];
  const own = trialPath();
  const started = await call(own, { method: "PUT", body: plan(1), headers: operator });
  assert.equal(started.status, 200);
  assert.equal(started.headers.get("cache-control"), "no-store");
  const result = await until(async () => (await call(`${own}/partial?cursor=0`, { headers: operator })).json(), isFinished);
  assert.equal(result.text, fakeReply(1));
  assert.equal(result.trial.object_version, started.headers.get("x-chat-run-worker-version"));

  const refusals = {
    "未ログイン": { origin: operator.origin },
    "運営者でない人": member,
    "知らない送信元": { ...operator, origin: "https://attacker.example" },
    "ほかの運営者の試し": otherOperator,
  };
  for (const [who, headers] of Object.entries(refusals)) {
    const read = await call(`${own}/partial?cursor=0`, { headers });
    assert.equal(read.status, 404, who);
    assert.equal((await read.text()).includes("つ目の文"), false, who);
    if (headers === otherOperator) continue;
    assert.equal((await call(trialPath(), { method: "PUT", body: plan(1), headers })).status, 404, who);
  }
  assert.equal((await call(trialPath(), { method: "PUT", body: plan(1), headers: { cookie: operator.cookie } })).status, 404, "送信元なしの書込み");
  assert.equal((await call(trialPath("not-a-uuid"), { method: "PUT", body: plan(1), headers: operator })).status, 404);
  for (const body of [{ seconds: 0, cpu_load: false }, { seconds: 601, cpu_load: false }, { seconds: 1.5, cpu_load: false }, { seconds: 1 }, { ...plan(1), extra: 1 }, []]) {
    assert.equal((await call(trialPath(), { method: "PUT", body, headers: operator })).status, 400, JSON.stringify(body));
  }
  for (const query of ["", "?cursor=", "?cursor=-1", "?cursor=01", "?cursor=1e3"]) {
    assert.equal((await call(`${own}/partial${query}`, { headers: operator })).status, 400, query);
  }
  assert.equal((await call(`${own}/partial?cursor=9999`, { headers: operator })).status, 409);
});

for (const [name, options] of [
  ["本番の設定では、部品がつながっていても", { vars: { APP_ENV: "production" } }],
  ["部品がつながっていない環境では", { durableObjects: {} }],
]) {
  test(`${name}、運営者にも 404 を返す`, async (t) => {
    const { call, signIn } = await startTrialApi(t, options);
    const headers = await signIn("trial-operator@example.test", { operator: true });
    assert.equal((await call("/api/v1/ops/overview", { headers })).status, 200, "運営者として入れている");
    assert.equal((await call(trialPath(), { method: "PUT", body: plan(1), headers })).status, 404);
    assert.equal((await call(`${trialPath()}/partial?cursor=0`, { headers })).status, 404);
  });
}

test("メンテナンス中は、待っていた試しも事業者へ送らずに失敗で閉じる", async (t) => {
  const { miniflare } = await startTrialWorker(t, { vars: { MAINTENANCE_MODE: "on" } });
  const trial = (await trialNamespace(miniflare))("maintenance");
  await trial.start(1);
  const result = await finished(trial);
  assert.equal(result.status, "failed");
  assert.equal(result.trial.provider_sends, 0);
});
