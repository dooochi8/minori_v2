import assert from "node:assert/strict";
import test from "node:test";

import { connect, main, report, runChecks, runDeployCheck, signIn } from "../scripts/chat-run-trial.mjs";

const sleep = async () => {};
const TRIAL_PATH = /^\/api\/v1\/ops\/chat-run-trials\/([0-9a-f-]{36})(\/partial)?$/u;
const json = (body, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(body), { status, headers });

function fakeWorker({ polls = 4, ending = "succeeded", keep = 1, sends = 1, version = () => "v1", offlineAt = -1, twoFactor = false } = {}) {
  const trials = new Map();
  const requests = [];
  let asked = 0;
  const send = async (url, { headers, body }) => {
    const { pathname, searchParams } = new URL(url);
    requests.push({ pathname, headers });
    if (pathname.endsWith("/sign-in/email")) return json(twoFactor ? { status: "two_factor_required" } : { status: "signed_in" }, { headers: { "set-cookie": "session=abc; Path=/; HttpOnly" } });
    if (pathname.endsWith("/verify-totp")) return json({}, { status: JSON.parse(body).code === "123456" ? 200 : 401 });
    const [, id, partial] = TRIAL_PATH.exec(pathname);
    if (headers.cookie === undefined) return json({ code: "NOT_FOUND" }, { status: 404 });
    if (partial === undefined && !trials.has(id)) trials.set(id, { seconds: JSON.parse(body).seconds, polls: 0 });
    const trial = trials.get(id);
    if (partial !== undefined && (asked += 1) === offlineAt) throw new TypeError("fetch failed");
    if (partial !== undefined) trial.polls += 1;
    const reply = "あ".repeat(trial.seconds * 10);
    const watched = trial === trials.values().next().value;
    const done = trial.polls >= (watched ? polls : 1);
    const written = done ? Math.floor(reply.length * keep) : Math.floor((reply.length * trial.polls) / (polls + 1));
    return json({
      text: reply.slice(Number(searchParams.get("cursor")), written), next_cursor: written, status: done ? ending : "writing",
      trial: { provider_sends: sends, database_calls: 50, reply_length: reply.length, written_length: written, started_at: "2026-12-29T00:00:00.000Z", finished_at: "2026-12-29T00:00:45.000Z", object_version: "v1" },
    }, { headers: { "x-chat-run-worker-version": version(trial.polls) } });
  };
  return { send, requests };
}

async function signedIn(worker, answers = ["secret"]) {
  const connection = connect("https://dev.example/path", { fetch: worker.send });
  await signIn(connection, { email: "operator@example.test", ask: async () => answers.shift() });
  return connection;
}

const failing = (rows) => rows.filter(({ ok }) => !ok).map(({ name }) => name);

test("全部そろっていれば全部 OK で、ログインの Cookie を付けて呼び、ログインなしの確認には付けない", async () => {
  const worker = fakeWorker({ offlineAt: 2 });
  const rows = await runChecks(await signedIn(worker), { sleep });
  assert.deepEqual(failing(rows), []);
  assert.equal(rows.length, 7);
  assert.match(rows.find(({ name }) => name.includes("途中の文章")).detail, /取り損ね 1 回/u);
  assert.ok(worker.requests.every(({ headers }) => headers.origin === "https://dev.example"));
  assert.equal(worker.requests.filter(({ pathname, headers }) => TRIAL_PATH.test(pathname) && headers.cookie === undefined).length, 2);
});

test("返事が切れた・2回送った結果を OK にしない", async () => {
  assert.deepEqual(failing(await runChecks(await signedIn(fakeWorker({ keep: 0.5 })), { sleep })), ["30秒を超える返事が最後まで届く", "取りに来る人がいなくても終わる"]);
  assert.deepEqual(failing(await runChecks(await signedIn(fakeWorker({ sends: 2 })), { sleep })), ["二重に始めても、送信は1回"]);
});

test("deploy の確認は、書き始めてから1回だけ頼み、版が変わらなければ deploy を見ていないと言い、切れたら NG にする", async () => {
  const said = [];
  const deployed = await runDeployCheck(await signedIn(fakeWorker({ version: (polls) => `v${polls > 2 ? 2 : 1}` })), { sleep, say: (line) => said.push(line) });
  assert.deepEqual(failing(deployed), []);
  assert.equal(said.length, 1);
  assert.deepEqual(failing(await runDeployCheck(await signedIn(fakeWorker()), { sleep, say: () => {} })), ["書いている間に deploy が入った"]);
  assert.deepEqual(failing(await runDeployCheck(await signedIn(fakeWorker({ ending: "unknown", keep: 0, version: String })), { sleep, say: () => {} })), ["deploy しても返事が切れない"]);
});

test("2段階認証のコードを聞き、通れない・入口が閉じている・終わらないときは、理由を出して止まる", async () => {
  await signedIn(fakeWorker({ twoFactor: true }), ["secret", "123456"]);
  await assert.rejects(signedIn(fakeWorker({ twoFactor: true }), ["secret", "000000"]), /2段階認証を通れない（401）/u);
  await assert.rejects(signedIn({ send: async () => json({}, { status: 401 }) }), /ログインできない（401）/u);
  const answering = (status) => connect("https://dev.example", { fetch: async () => json({}, { status }) });
  await assert.rejects(runChecks(answering(404), { sleep }), /試しの入口が 404/u);
  await assert.rejects(runChecks(answering(503), { sleep }), /試しを始められない（503）/u);
  await assert.rejects(runDeployCheck(await signedIn(fakeWorker({ polls: 10_000 })), { sleep, say: () => {} }), /時間内に終わらない/u);
});

test("表は日本時間で出し、引数が足りないときは使い方を出して 2 で終わる", async (t) => {
  assert.equal(report([{ name: "確認", ok: false, detail: "中身" }], new Date("2026-12-29T15:00:00Z")),
    "実行: 2026/12/30 0:00:00 JST\n\n| 確かめたこと | 結果 | 中身 |\n| --- | --- | --- |\n| 確認 | NG | 中身 |");
  const log = t.mock.method(console, "log", () => {});
  assert.equal(await main([]), 2);
  assert.equal(await main(["--help"]), 0);
  assert.match(log.mock.calls[0].arguments[0], /--during-deploy/u);
});
