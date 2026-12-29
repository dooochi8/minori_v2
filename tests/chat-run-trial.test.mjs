import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { connect, main, report, runChecks, runDeployCheck, signIn, trialOrigin } from "../scripts/chat-run-trial.mjs";

const TRIAL_PATH = /^\/api\/v1\/ops\/chat-run-trials\/([0-9a-f-]{36})(\/partial)?$/u;
const json = (body, { status = 200, headers = {} } = {}) => new Response(JSON.stringify(body), { status, headers });

const REPLY_CHARACTERS_PER_SECOND = 10;

function fakeWorker({ sleepOnceAt = Infinity, sleepFor = 0, unattendedDelay = 0, ending = "succeeded", cutAt = Infinity, sends = 1, version = () => "v1", failAt = () => false, twoFactor = false, anonymousReads = false, stuck = false, cpuEnding = "succeeded", latency = 0, databaseCalls = 50, ranSeconds, keep = (written) => written, deliver = (text) => text, anonymousStatus = 404 } = {}) {
  let now = 0;
  const trials = new Map();
  const requests = [];
  const starts = [];
  let slept = false;
  const sleep = async (ms) => {
    now += ms;
    if (slept || now < sleepOnceAt * 1_000) return;
    slept = true;
    now += sleepFor * 1_000;
  };
  const clock = () => now;
  const send = async (url, { headers, body, redirect }) => {
    const { pathname, searchParams } = new URL(url);
    requests.push({ pathname, headers, redirect });
    if (pathname.endsWith("/sign-in/email")) return json(twoFactor ? { status: "two_factor_required" } : { status: "signed_in" }, { headers: { "set-cookie": "session=abc; Path=/; HttpOnly" } });
    if (pathname.endsWith("/verify-totp")) return json({}, { status: JSON.parse(body).code === "123456" ? 200 : 401 });
    const [, id, partial] = TRIAL_PATH.exec(pathname);
    now += latency;
    if (failAt({ now, partial: partial !== undefined, order: [...trials.keys()].indexOf(id), elapsed: (now - (trials.get(id)?.startedAt ?? now)) / 1_000, cpuLoad: body !== undefined && JSON.parse(body).cpu_load })) throw new TypeError("fetch failed");
    if (headers.cookie === undefined && !(anonymousReads && partial !== undefined)) return json({ code: "NOT_FOUND" }, { status: anonymousStatus });
    if (partial === undefined) {
      starts.push(JSON.parse(body));
      if (!trials.has(id)) trials.set(id, { seconds: JSON.parse(body).seconds, cpuLoad: JSON.parse(body).cpu_load, startedAt: now + (trials.size === 1 ? unattendedDelay : 0) });
      return json({});
    }
    const trial = trials.get(id);
    if (trial === undefined) return json({ code: "CHAT_RUN_TRIAL_NOT_FOUND" }, { status: 404 });
    const whole = trial.seconds * REPLY_CHARACTERS_PER_SECOND;
    const elapsed = Math.max(0, (now - trial.startedAt) / 1_000);
    const cut = elapsed >= cutAt;
    const done = !stuck && (cut || elapsed >= trial.seconds);
    const written = cut ? 0 : keep(Math.min(whole, Math.floor(elapsed * REPLY_CHARACTERS_PER_SECOND)), { done });
    const finalStatus = trial.cpuLoad ? cpuEnding : ending;
    const status = done ? (cut ? "unknown" : finalStatus) : "writing";
    const cursor = Number(searchParams.get("cursor"));
    return json({
      text: deliver("あ".repeat(Math.max(0, written - cursor)), { status, cursor }), next_cursor: written, status,
      trial: {
        provider_sends: sends, database_calls: databaseCalls, reply_length: whole, written_length: written,
        started_at: "2026-12-29T00:00:00.000Z", finished_at: done ? new Date(Date.UTC(2026, 11, 29) + (ranSeconds ?? trial.seconds) * 1_000).toISOString() : null, object_version: "v1",
      },
    }, { headers: { "x-chat-run-worker-version": version(elapsed) } });
  };
  return { send, requests, starts, options: { sleep, now: clock } };
}

async function signedIn(worker, answers = ["secret"]) {
  const connection = connect("https://minori-v2-dev.example.workers.dev/path", { fetch: worker.send });
  await signIn(connection, { email: "operator@example.test", ask: async () => answers.shift() });
  return connection;
}

async function check(options) {
  const worker = fakeWorker(options);
  const rows = await runChecks(await signedIn(worker), worker.options);
  return { worker, rows };
}

async function checkDeploy(options) {
  const worker = fakeWorker(options);
  const said = [];
  const rows = await runDeployCheck(await signedIn(worker), { ...worker.options, say: (line) => said.push(line) });
  return { said, results: rows.map(({ ok }) => ok), rows };
}

const named = (rows, result) => rows.filter(({ ok }) => ok === result).map(({ name }) => name);

test("全部そろっていれば全部 OK で、ログインの Cookie を付けて呼び、ログインなしの確認には付けず、転送先へは送らない", async () => {
  const { worker, rows } = await check({ failAt: ({ now, partial }) => partial && now === 2_000 });
  assert.equal(named(rows, true).length, 7);
  assert.match(rows.find(({ name }) => name.includes("途中の文章")).detail, /取り損ね 1 回/u);
  assert.ok(worker.requests.every(({ headers, redirect }) => headers.origin === "https://minori-v2-dev.example.workers.dev" && redirect === "error"));
  assert.equal(worker.requests.filter(({ pathname, headers }) => TRIAL_PATH.test(pathname) && headers.cookie === undefined).length, 2);
});

const LONG = "30秒を超える返事が最後まで届く";
const ALONE = "取りに来る人がいなくても終わる";
const TWICE = "二重に始めても、送信は1回";
const DATABASE = "1回の起動で DB を50回呼んでも終わる";
const PARTIAL = "書いている間に、途中の文章を返せる";
const CPU = "CPU を約0.1秒使っても止められない";
const ANONYMOUS = "ログインなしでは 404";

for (const [what, options, { ng = [], unchecked = [] }] of [
  ["32秒で切れた", { cutAt: 32 }, { ng: [LONG, ALONE, DATABASE] }],
  ["20秒しか書いていない", { ranSeconds: 20 }, { ng: [LONG] }],
  ["成功なのに文章が足りない", { keep: (written, { done }) => done ? written - 1 : written }, { ng: [LONG, ALONE, CPU] }],
  ["書き終えたが、最後の分が届かない", { deliver: (text, { status }) => status === "succeeded" ? "" : text, latency: 100 }, { unchecked: [LONG] }],
  ["送る前に失敗した", { ending: "failed", cpuEnding: "failed", sends: 0, keep: () => 0 }, { unchecked: [LONG, ALONE, TWICE, DATABASE, PARTIAL, CPU] }],
  ["2回送った", { sends: 2 }, { ng: [TWICE] }],
  ["DB を49回しか呼んでいない", { databaseCalls: 49 }, { ng: [DATABASE] }],
  ["書き終わるまで文章を返さない", { deliver: (text, { status }) => status === "writing" ? "" : text }, { ng: [PARTIAL] }],
  ["CPU の負荷だけ止められた", { cpuEnding: "unknown" }, { ng: [CPU] }],
  ["ログインなしで読めた", { anonymousReads: true }, { ng: [ANONYMOUS] }],
  ["ログインなしの確認が障害で 503 になった", { anonymousStatus: 503 }, { unchecked: [ANONYMOUS] }],
]) {
  test(`${what}ときは、当てはまる行だけを NG か未確認にする`, async () => {
    const { rows } = await check(options);
    assert.deepEqual({ ng: named(rows, false), unchecked: named(rows, null) }, { ng, unchecked });
  });
}

test("終わらない返事は、待つ時間を過ぎたら NG にして表を出す", async () => {
  const { rows } = await check({ stuck: true });
  assert.match(rows[0].detail, /^時間内に終わらない/u);
  assert.equal(rows[0].ok, false);
});

test("45秒の返事を見終わったあとに通信が途切れても、終わった確認の表を失わない", async () => {
  const outages = [
    [({ now, partial, order }) => !partial && order === 0 && now >= 45_000, TWICE],
    [({ now, partial, order }) => partial && order === 0 && now >= 60_000, TWICE],
    [({ cpuLoad }) => cpuLoad === true, CPU],
    [({ partial, order }) => partial && order === 2, CPU],
  ];
  for (const [failAt, unchecked] of outages) {
    const { rows } = await check({ failAt });
    assert.equal(rows.length, 7);
    assert.deepEqual(named(rows, false), []);
    assert.ok(named(rows, null).includes(unchecked), unchecked);
  }
});

const outage = (from, to) => ({ failAt: ({ now, partial, order }) => partial && order === 0 && now >= from * 1_000 && now < to * 1_000 });

test("返事の途中で通信が途切れたりパソコンが眠ったりしても、読み直せれば判定し、読めなければ NG でなく未確認にする", async () => {
  assert.equal(named((await check(outage(40, 108))).rows, true).length, 7);
  const unseen = (await check(outage(40, 150))).rows;
  assert.deepEqual([named(unseen, false), named(unseen, null)], [[], [LONG, TWICE, DATABASE, ANONYMOUS]]);
  const slept = (await check({ sleepOnceAt: 20, sleepFor: 120 })).rows;
  assert.equal(named(slept, true).length, 7);
  const cpuLost = (await check({ failAt: ({ partial, order, elapsed }) => partial && order === 2 && elapsed >= 1 })).rows;
  assert.deepEqual([named(cpuLost, false), named(cpuLost, null)], [[], [CPU]]);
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

test("同じ試しを6回始め、CPU の負荷は、ほかの返事を見終わってから1回だけ始める", async () => {
  const { worker } = await check();
  const trialCalls = worker.requests.filter(({ pathname }) => TRIAL_PATH.test(pathname)).map(({ pathname }) => TRIAL_PATH.exec(pathname));
  const loaded = trialCalls.at(-1)[1];
  const firstLoaded = trialCalls.findIndex(([, id]) => id === loaded);
  assert.ok(trialCalls.slice(firstLoaded).every(([, id]) => id === loaded));
  assert.equal(new Set(trialCalls.slice(0, firstLoaded).map(([, id]) => id)).size, 3);
  assert.deepEqual(worker.starts.map(({ seconds, cpu_load: cpuLoad }) => [seconds, cpuLoad]), [...Array.from({ length: 7 }, () => [45, false]), [1, true]]);
});

test("deploy の確認は、頼んだあとに新しい版で100秒以上書き続けたときだけ OK にし、見ていなければ未確認、切れたら NG にする", async () => {
  const versionFrom = (seconds) => (elapsed) => elapsed >= seconds ? "v2" : "v1";
  const deployed = await checkDeploy({ version: versionFrom(60) });
  assert.deepEqual(deployed.results, [true, true, true]);
  assert.equal(deployed.said.length, 1);
  assert.match(deployed.said[0], /あと150秒以内/u);

  for (const latency of [100, 400]) assert.deepEqual((await checkDeploy({ latency, version: versionFrom(10 + 10 * latency / 1_000 + 150) })).results, [true, true, true], `案内どおりに終えた deploy、通信 ${latency}ms`);
  assert.deepEqual((await checkDeploy()).results, [null, null, null], "deploy していない");
  assert.deepEqual((await checkDeploy({ version: versionFrom(250) })).results, [null, null, null], "終わる間際の deploy");
  assert.deepEqual((await checkDeploy({ version: versionFrom(300) })).results, [null, null, null], "書き終わってからの deploy");
  assert.deepEqual((await checkDeploy({ version: versionFrom(5) })).results, [null, null, null], "頼む前の deploy");
  assert.deepEqual((await checkDeploy({ version: versionFrom(60), ...outage(200, 1_000) })).results, [true, null, true], "deploy のあと、最後まで見届けられない");
  assert.deepEqual((await checkDeploy({ version: versionFrom(60), sleepOnceAt: 200, sleepFor: 180 })).results, [true, true, true], "deploy のあと、書き終わるまでパソコンが眠った");
  assert.deepEqual((await checkDeploy({ version: versionFrom(250), sleepOnceAt: 255, sleepFor: 180 })).results, [null, null, null], "終わる間際の deploy のあとに眠った");
  assert.deepEqual((await checkDeploy({ version: versionFrom(60), sends: 2 })).results, [true, true, false], "2回送った");
  assert.deepEqual((await checkDeploy({ version: versionFrom(60), ending: "failed", keep: () => 0, sends: 0 })).results, [true, null, null], "送る前に失敗した");

  assert.deepEqual((await checkDeploy({ version: versionFrom(60), cutAt: 60 })).results, [true, false, true], "すぐ入れ替わって切れた");
  assert.deepEqual((await checkDeploy({ cutAt: 60 })).results, [null, false, null], "deploy と関係なく切れた");
});

test("2段階認証のコードを聞き、通れない・入口が閉じている・読めないときは、理由を出して止まる", async () => {
  await signedIn(fakeWorker({ twoFactor: true }), ["secret", "123456"]);
  await assert.rejects(signedIn(fakeWorker({ twoFactor: true }), ["secret", "000000"]), /2段階認証を通れない（401）/u);
  await assert.rejects(signedIn({ send: async () => json({}, { status: 401 }) }), /ログインできない（401）/u);
    const { options } = fakeWorker();
  const answering = (status) => connect("https://minori-v2-dev.example.workers.dev", { fetch: async () => json({}, { status }) });
  await assert.rejects(runChecks(answering(404), options), /試しの入口が 404/u);
  await assert.rejects(runChecks(answering(503), options), /試しを始められない（503）/u);
  await assert.rejects(runChecks(answering(403), options), /規約への同意/u);
  await assert.rejects(signedIn({ send: async () => { throw new TypeError("fetch failed"); } }), /つながらない。--url のつづり/u);
  await assert.rejects(checkDeploy({ failAt: ({ partial }) => partial }), /一度も読めない/u);
});

test("開発環境の固定 URL と手元のほかには、パスワードを送らずに止まる", () => {
  const refused = [
    "http://minori-v2-dev.example.workers.dev", "https://minori-v2-dev.<account-subdomain>.workers.dev", "https://minori-v2.example.workers.dev",
    "https://minori-v2-dev.example.workers.dev.evil.example", "http://localhost.evil.example", "https://evil.example", "dev.example", "",
  ];
  for (const url of refused) assert.throws(() => trialOrigin(url), /開発環境の固定 URL を書く/u, url);
  assert.equal(trialOrigin("https://minori-v2-dev.example.workers.dev/path?x=1"), "https://minori-v2-dev.example.workers.dev");
  assert.equal(trialOrigin("http://127.0.0.1:8787/"), "http://127.0.0.1:8787");
});

test("パスワードを聞いている間に入力が終わったときと、つながらないときは、理由を出して止まり、パスワードを出さない", () => {
  const script = fileURLToPath(new URL("../scripts/chat-run-trial.mjs", import.meta.url));
  for (const [input, reason] of [["", /入力が終わったので中止した/u], ["secret\n", /つながらない/u]]) {
    const { status, stderr, stdout } = spawnSync(process.execPath, [script, "--url", "http://127.0.0.1:9", "--email", "operator@example.test"], { input, encoding: "utf8" });
    assert.deepEqual([status, stdout], [1, ""]);
    assert.match(stderr, reason);
    assert.equal(stderr.includes("secret"), false);
  }
});

test("表を出し、全部 OK のときだけ終了コードが 0 になり、聞く窓口は必ず閉じる", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const runMain = async (flags, options) => {
    const worker = fakeWorker(options);
    let closed = 0;
    const openPrompt = () => ({ ask: async () => "secret", close: () => { closed += 1; } });
    const status = await main(["--url", "https://minori-v2-dev.example.workers.dev", "--email", "operator@example.test", ...flags], { openPrompt, fetch: worker.send, ...worker.options });
    return [status, closed];
  };
  assert.deepEqual(await runMain([], {}), [0, 1]);
  assert.match(log.mock.calls.at(-1).arguments[0], /ログインなしでは 404/u);
  assert.deepEqual(await runMain([], { sends: 2 }), [1, 1]);
  assert.deepEqual(await runMain([], { anonymousStatus: 503 }), [1, 1]);
  assert.deepEqual(await runMain(["--during-deploy"], { version: (elapsed) => elapsed >= 60 ? "v2" : "v1" }), [0, 1]);
  assert.match(log.mock.calls.at(-1).arguments[0], /新しい版に替わった/u);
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
