import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { connect, main, report, runChecks, runDeployCheck, signIn, trialOrigin } from "../scripts/chat-run-trial.mjs";

const TRIAL_PATH = /^\/api\/v1\/ops\/chat-run-trials\/([0-9a-f-]{36})(\/partial)?$/u;
const json = (body, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(body), { status, headers });

const REPLY_CHARACTERS_PER_SECOND = 10;

function fakeWorker({ unattendedDelay = 0, ending = "succeeded", cutAt = Infinity, sends = 1, version = () => "v1", failAt = () => false, twoFactor = false, anonymousReads = false, stuck = false } = {}) {
  let now = 0;
  const trials = new Map();
  const requests = [];
  const sleep = async (ms) => { now += ms; };
  const send = async (url, { headers, body, redirect }) => {
    const { pathname, searchParams } = new URL(url);
    requests.push({ pathname, headers, redirect });
    if (pathname.endsWith("/sign-in/email")) return json(twoFactor ? { status: "two_factor_required" } : { status: "signed_in" }, { headers: { "set-cookie": "session=abc; Path=/; HttpOnly" } });
    if (pathname.endsWith("/verify-totp")) return json({}, { status: JSON.parse(body).code === "123456" ? 200 : 401 });
    const [, id, partial] = TRIAL_PATH.exec(pathname);
    if (failAt({ now, partial: partial !== undefined, order: [...trials.keys()].indexOf(id) })) throw new TypeError("fetch failed");
    if (headers.cookie === undefined && !(anonymousReads && partial !== undefined)) return json({ code: "NOT_FOUND" }, { status: 404 });
    if (partial === undefined) {
      if (!trials.has(id)) trials.set(id, { seconds: JSON.parse(body).seconds, startedAt: now + (trials.size === 1 ? unattendedDelay : 0) });
      return json({});
    }
    const trial = trials.get(id);
    if (trial === undefined) return json({ code: "CHAT_RUN_TRIAL_NOT_FOUND" }, { status: 404 });
    const whole = trial.seconds * REPLY_CHARACTERS_PER_SECOND;
    const elapsed = Math.max(0, (now - trial.startedAt) / 1_000);
    const cut = elapsed >= cutAt;
    const done = !stuck && (cut || elapsed >= trial.seconds);
    const written = cut ? 0 : Math.min(whole, Math.floor(elapsed * REPLY_CHARACTERS_PER_SECOND));
    const status = done ? (cut ? "unknown" : ending) : "writing";
    return json({
      text: "あ".repeat(Math.max(0, written - Number(searchParams.get("cursor")))), next_cursor: written, status,
      trial: {
        provider_sends: sends, database_calls: 50, reply_length: whole, written_length: written,
        started_at: "2026-12-29T00:00:00.000Z", finished_at: done ? new Date(Date.UTC(2026, 11, 29) + trial.seconds * 1_000).toISOString() : null, object_version: "v1",
      },
    }, { headers: { "x-chat-run-worker-version": version(elapsed) } });
  };
  return { send, requests, sleep };
}

async function signedIn(worker, answers = ["secret"]) {
  const connection = connect("https://dev.example/path", { fetch: worker.send });
  await signIn(connection, { email: "operator@example.test", ask: async () => answers.shift() });
  return connection;
}

async function check(options) {
  const worker = fakeWorker(options);
  const rows = await runChecks(await signedIn(worker), { sleep: worker.sleep });
  return { worker, rows };
}

async function checkDeploy(options) {
  const worker = fakeWorker(options);
  const said = [];
  const rows = await runDeployCheck(await signedIn(worker), { sleep: worker.sleep, say: (line) => said.push(line) });
  return { said, results: rows.map(({ ok }) => ok), rows };
}

const named = (rows, result) => rows.filter(({ ok }) => ok === result).map(({ name }) => name);

test("全部そろっていれば全部 OK で、ログインの Cookie を付けて呼び、ログインなしの確認には付けず、転送先へは送らない", async () => {
  const { worker, rows } = await check({ failAt: ({ now, partial }) => partial && now === 2_000 });
  assert.equal(named(rows, true).length, 7);
  assert.match(rows.find(({ name }) => name.includes("途中の文章")).detail, /取り損ね 1 回/u);
  assert.ok(worker.requests.every(({ headers, redirect }) => headers.origin === "https://dev.example" && redirect === "error"));
  assert.equal(worker.requests.filter(({ pathname, headers }) => TRIAL_PATH.test(pathname) && headers.cookie === undefined).length, 2);
});

test("返事が切れた・2回送った・ログインなしで読めた結果を OK にしない", async () => {
  assert.deepEqual(named((await check({ cutAt: 32 })).rows, false), ["30秒を超える返事が最後まで届く", "取りに来る人がいなくても終わる", "1回の起動で DB を50回呼んでも終わる"]);
  assert.deepEqual(named((await check({ sends: 2 })).rows, false), ["二重に始めても、送信は1回"]);
  assert.deepEqual(named((await check({ anonymousReads: true })).rows, false), ["ログインなしでは 404"]);
  const { rows } = await check({ stuck: true });
  assert.match(rows[0].detail, /^時間内に終わらない/u);
  assert.equal(rows[0].ok, false);
});

test("無人の返事は、読みに行ったときに終わっていなければ OK にも NG にもせず、あとから通信が途切れても表を失わない", async () => {
  assert.deepEqual(named((await check({ unattendedDelay: 7_000 })).rows, null), []);
  const { rows } = await check({ unattendedDelay: 30_000 });
  assert.deepEqual([named(rows, null), named(rows, false)], [["取りに来る人がいなくても終わる"], []]);
  const lostOnce = await check({ failAt: ({ now, partial, order }) => partial && order === 1 && now === 60_000 });
  assert.equal(named(lostOnce.rows, true).length, 7);
  const lostAlways = await check({ failAt: ({ partial, order }) => partial && order === 1 });
  assert.deepEqual([named(lostAlways.rows, null), named(lostAlways.rows, false)], [["取りに来る人がいなくても終わる"], []]);
});

test("CPU の負荷は、ほかの返事を見終わってから始める", async () => {
  const { worker } = await check();
  const trialCalls = worker.requests.filter(({ pathname }) => TRIAL_PATH.test(pathname)).map(({ pathname }) => TRIAL_PATH.exec(pathname));
  const loaded = trialCalls.at(-1)[1];
  const firstLoaded = trialCalls.findIndex(([, id]) => id === loaded);
  assert.ok(trialCalls.slice(firstLoaded).every(([, id]) => id === loaded));
  assert.equal(new Set(trialCalls.slice(0, firstLoaded).map(([, id]) => id)).size, 3);
});

test("deploy の確認は、頼んだあとに新しい版で100秒以上書き続けたときだけ OK にし、見ていなければ未確認、切れたら NG にする", async () => {
  const versionFrom = (seconds) => (elapsed) => elapsed >= seconds ? "v2" : "v1";
  const deployed = await checkDeploy({ version: versionFrom(60) });
  assert.deepEqual(deployed.results, [true, true, true]);
  assert.equal(deployed.said.length, 1);
  assert.match(deployed.said[0], /あと180秒以内/u);

  assert.deepEqual((await checkDeploy()).results, [null, null, null], "deploy していない");
  assert.deepEqual((await checkDeploy({ version: versionFrom(250) })).results, [null, null, null], "終わる間際の deploy");
  assert.deepEqual((await checkDeploy({ version: versionFrom(300) })).results, [null, null, null], "書き終わってからの deploy");
  assert.deepEqual((await checkDeploy({ version: versionFrom(5) })).results, [null, null, null], "頼む前の deploy");
  assert.deepEqual((await checkDeploy({ version: versionFrom(60), sends: 2 })).results, [true, true, false]);

  assert.deepEqual((await checkDeploy({ version: versionFrom(60), cutAt: 60 })).results, [true, false, true], "すぐ入れ替わって切れた");
  assert.deepEqual((await checkDeploy({ cutAt: 60 })).results, [null, false, null], "deploy と関係なく切れた");
});

test("2段階認証のコードを聞き、通れない・入口が閉じている・読めないときは、理由を出して止まる", async () => {
  await signedIn(fakeWorker({ twoFactor: true }), ["secret", "123456"]);
  await assert.rejects(signedIn(fakeWorker({ twoFactor: true }), ["secret", "000000"]), /2段階認証を通れない（401）/u);
  await assert.rejects(signedIn({ send: async () => json({}, { status: 401 }) }), /ログインできない（401）/u);
    const { sleep } = fakeWorker();
  const answering = (status) => connect("https://dev.example", { fetch: async () => json({}, { status }) });
  await assert.rejects(runChecks(answering(404), { sleep }), /試しの入口が 404/u);
  await assert.rejects(runChecks(answering(503), { sleep }), /試しを始められない（503）/u);
  await assert.rejects(checkDeploy({ failAt: ({ partial }) => partial }), /一度も読めない/u);
});

test("パスワードを平文で送る URL と、書き換え忘れた URL では、何も送らずに止まる", () => {
  for (const url of ["http://dev.example", "https://minori-v2-dev.<account-subdomain>.workers.dev", "dev.example", ""]) assert.throws(() => trialOrigin(url), /https:\/\//u, url);
  assert.equal(trialOrigin("https://dev.example/path?x=1"), "https://dev.example");
  assert.equal(trialOrigin("http://127.0.0.1:8787/"), "http://127.0.0.1:8787");
});

test("パスワードを聞いている間に入力が終わったら、ログインを試さずに止まる", () => {
  const script = fileURLToPath(new URL("../scripts/chat-run-trial.mjs", import.meta.url));
  const { status, stderr, stdout } = spawnSync(process.execPath, [script, "--url", "http://127.0.0.1:9", "--email", "operator@example.test"], { input: "", encoding: "utf8" });
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /入力が終わったので中止した/u);
});

test("表は日本時間で OK・NG・未確認を分けて出し、引数が足りないときは使い方を出して 2 で終わる", async (t) => {
  const rows = [true, false, null].map((ok) => ({ name: "確認", ok, detail: "中身" }));
  assert.equal(report(rows, new Date("2026-12-29T15:00:00Z")),
    "実行: 2026/12/30 0:00:00 JST\n\n| 確かめたこと | 結果 | 中身 |\n| --- | --- | --- |\n| 確認 | OK | 中身 |\n| 確認 | NG | 中身 |\n| 確認 | 未確認 | 中身 |");
  const log = t.mock.method(console, "log", () => {});
  assert.equal(await main([]), 2);
  assert.equal(await main(["--help"]), 0);
  assert.match(log.mock.calls[0].arguments[0], /--during-deploy/u);
});
