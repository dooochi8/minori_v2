#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { markdownRow } from "./markdown-table.mjs";
import { sleep as realSleep } from "./sleep.mjs";

const LONG_REPLY_SECONDS = 45;
const DEPLOY_REPLY_SECONDS = 300;
const LONGEST_REAL_REPLY_SECONDS = 100;
const STEADY_VERSION_POLLS = 10;
const POLL_INTERVAL_MS = 1_000;
const SLACK_MS = 60_000;
const ALONE_MARGIN_MS = 15_000;
const ATTEMPTS = 5;
const DATABASE_CALLS = 50;
const RUNNING = new Set(["preparing", "writing"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const RESULT_LABELS = new Map([[true, "OK"], [false, "NG"], [null, "未確認"]]);

const usage = `使い方:
  node scripts/chat-run-trial.mjs --url 開発環境の固定URL --email 運営者のメール [--during-deploy]

Durable Object の小さな実物（HIRANO-872）を、配った先で確かめる。AI は呼ばない。
付けないとき: 約1分。45秒の返事・無人・二重開始・DB の回数・途中の文章・CPU・入口の閉じ方を見る。
--during-deploy: 約5分の返事を始める。「deploy してください」と出たら、別のターミナルで deploy する。
パスワード（と2段階認証のコード）は、起動したあとに聞く。画面に出さず、どこにも残さない。
結果は OK・NG・未確認（確かめられなかった）の3つ。全部 OK のときだけ、終了コードが 0 になる。`;

export function trialOrigin(url) {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  const allowed = parsed !== null && (parsed.protocol === "https:" || (parsed.protocol === "http:" && LOCAL_HOSTS.has(parsed.hostname)));
  if (!allowed) throw new Error("--url には、https:// で始まる開発環境の固定 URL を書く。< > の所は自分の値に替える。");
  return parsed.origin;
}

export function connect(url, { fetch: send = fetch } = {}) {
  const origin = trialOrigin(url);
  const cookies = new Map();
  const cookieHeader = () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  async function call(path, { method = "GET", body, anonymous = false } = {}) {
    const response = await send(`${origin}${path}`, {
      method,
      redirect: "error",
      headers: {
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(anonymous || cookies.size === 0 ? {} : { cookie: cookieHeader() }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      if (!anonymous) cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }
  return { call };
}

export async function signIn({ call }, { email, ask }) {
  const response = await call("/api/auth/sign-in/email", { method: "POST", body: { email, password: await ask("パスワード: ") } });
  if (response.status !== 200) throw new Error(`ログインできない（${response.status}）。メールとパスワードを確かめる。`);
  if ((await response.json()).status !== "two_factor_required") return;
  const verified = await call("/api/auth/two-factor/verify-totp", { method: "POST", body: { code: await ask("2段階認証の6桁のコード: ") } });
  if (verified.status !== 200) throw new Error(`2段階認証を通れない（${verified.status}）。`);
}

async function retrying(attempt, sleep) {
  let result;
  for (let count = 0; count < ATTEMPTS; count += 1) {
    result = await attempt().catch(() => ({ failure: "通信" }));
    if (result.failure === undefined) return result;
    await sleep(POLL_INTERVAL_MS);
  }
  return result;
}

function startFailure(failure) {
  return new Error(failure === 404
    ? "試しの入口が 404。運営者として登録したアカウントか、開発環境か、deploy 済みかを確かめる。"
    : `試しを始められない（${failure}）。`);
}

function trialAt({ call }, sleep) {
  const path = `/api/v1/ops/chat-run-trials/${randomUUID()}`;
  return {
    path,
    start: async (seconds, cpuLoad = false) => {
      const { failure } = await retrying(async () => {
        const { status } = await call(path, { method: "PUT", body: { seconds, cpu_load: cpuLoad } });
        return status === 200 ? {} : { failure: status };
      }, sleep);
      if (failure !== undefined) throw startFailure(failure);
    },
    partial: async (cursor) => {
      const response = await call(`${path}/partial?cursor=${cursor}`);
      return response.status === 200
        ? { ...(await response.json()), workerVersion: response.headers.get("x-chat-run-worker-version") }
        : { failure: response.status };
    },
  };
}

async function watch(trial, seconds, { sleep, onPoll = () => {} }) {
  const seen = { received: "", writingDeliveries: 0, failures: 0, last: undefined };
  for (let waited = 0; waited <= seconds * 1_000 + SLACK_MS; waited += POLL_INTERVAL_MS) {
    const part = await trial.partial(seen.received.length).catch(() => ({ failure: "通信" }));
    if (part.failure === undefined) {
      seen.received += part.text;
      seen.last = part;
      if (part.status === "writing" && part.text !== "") seen.writingDeliveries += 1;
      onPoll(part, waited);
      if (!RUNNING.has(part.status)) return seen;
    } else {
      seen.failures += 1;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  if (seen.last === undefined) throw new Error("始めた試しの続きを、一度も読めない。");
  return seen;
}

const row = (name, ok, detail) => ({ name, ok, detail });
const ENDINGS = new Map([["succeeded", "最後まで書いた"], ["failed", "送る前に失敗した"], ["unknown", "途中で切れた"]]);
const ending = ({ status }) => ENDINGS.get(status) ?? "時間内に終わらない";

function ranSeconds({ trial }) {
  return trial.finished_at === null ? null : (Date.parse(trial.finished_at) - Date.parse(trial.started_at)) / 1_000;
}

function aloneRow(part) {
  const name = "取りに来る人がいなくても終わる";
  if (part.failure !== undefined) return row(name, null, `結果を読めない（${part.failure}）`);
  if (RUNNING.has(part.status)) return row(name, null, "読みに行ったとき、まだ書いていた。もう一度実行する");
  const { written_length: written, reply_length: whole } = part.trial;
  return row(name, part.status === "succeeded" && written === whole, `${ending(part)}、${written}/${whole} 文字`);
}

export async function runChecks(connection, { sleep = realSleep } = {}) {
  const [watched, alone, loaded, unknownTrial] = Array.from({ length: 4 }, () => trialAt(connection, sleep));
  await Promise.all([...Array.from({ length: 5 }, () => watched.start(LONG_REPLY_SECONDS)), alone.start(LONG_REPLY_SECONDS)]);
  const long = await watch(watched, LONG_REPLY_SECONDS, { sleep });
  await watched.start(LONG_REPLY_SECONDS);
  await sleep(ALONE_MARGIN_MS);
  const aloneResult = await retrying(() => alone.partial(0), sleep);
  const again = await retrying(() => watched.partial(0), sleep);
  const anonymousStatus = (path, init) => connection.call(path, { ...init, anonymous: true }).then(({ status }) => status, () => "通信");
  const statuses = [
    await anonymousStatus(unknownTrial.path, { method: "PUT", body: { seconds: 1, cpu_load: false } }),
    await anonymousStatus(`${watched.path}/partial?cursor=0`),
  ];
  await loaded.start(1, true);
  const heavy = await watch(loaded, 1, { sleep });
  const { last, received, writingDeliveries, failures } = long;
  const { trial } = last;
  const finished = last.status === "succeeded";
  const seconds = ranSeconds(last);
  const sends = again.trial?.provider_sends;
  return [
    row("30秒を超える返事が最後まで届く", finished && received.length === trial.reply_length && seconds > 30,
      `${ending(last)}、${received.length}/${trial.reply_length} 文字${seconds === null ? "" : `、${seconds} 秒`}`),
    aloneRow(aloneResult),
    row("二重に始めても、送信は1回", sends === undefined ? null : sends === 1, `6回始めて、送信 ${sends ?? "不明"} 回`),
    row(`1回の起動で DB を${DATABASE_CALLS}回呼んでも終わる`, finished && trial.database_calls === DATABASE_CALLS, `${trial.database_calls} 回呼んで、${ending(last)}`),
    row("書いている間に、途中の文章を返せる", writingDeliveries >= 2, `書いている間に ${writingDeliveries} 回届いた。取り損ね ${failures} 回`),
    row("CPU を約0.1秒使っても止められない", heavy.last.status === "succeeded", ending(heavy.last)),
    row("ログインなしでは 404", statuses.every((status) => status === 404), statuses.join("・")),
  ];
}

function deployWatcher(say) {
  const before = new Set();
  let steadyPolls = 0;
  let steadyVersion;
  let asked = false;
  let deployedAt = null;
  let lastAt = 0;
  return {
    onPoll({ status, workerVersion }, waited) {
      lastAt = waited;
      if (asked) {
        if (!before.has(workerVersion) && status !== "succeeded") deployedAt ??= waited;
        return;
      }
      before.add(workerVersion);
      steadyPolls = workerVersion === steadyVersion ? steadyPolls + 1 : 1;
      steadyVersion = workerVersion;
      if (status !== "writing" || steadyPolls < STEADY_VERSION_POLLS) return;
      asked = true;
      say(`返事を書いています。いま、別のターミナルで deploy してください（あと${DEPLOY_REPLY_SECONDS - LONGEST_REAL_REPLY_SECONDS - STEADY_VERSION_POLLS * 2}秒以内に終わるように）。`);
    },
    writingSecondsAfterDeploy: () => deployedAt === null ? null : (lastAt - deployedAt) / 1_000,
  };
}

export async function runDeployCheck(connection, { sleep = realSleep, say = console.log } = {}) {
  const trial = trialAt(connection, sleep);
  await trial.start(DEPLOY_REPLY_SECONDS);
  const watcher = deployWatcher(say);
  const { last, received, failures } = await watch(trial, DEPLOY_REPLY_SECONDS, { sleep, onPoll: watcher.onPoll });
  const complete = last.status === "succeeded" && received.length === last.trial.reply_length;
  const after = watcher.writingSecondsAfterDeploy();
  const deployed = after !== null && (!complete || after >= LONGEST_REAL_REPLY_SECONDS);
  const whenDeployed = (ok) => ok ? (deployed ? true : null) : false;
  const sends = last.trial.provider_sends;
  return [
    row("書いている間に、新しい版に替わった", deployed ? true : null,
      after === null ? "書いている間に、新しい版を見ていない" : `新しい版になってから ${after} 秒書いた（切れずに終わったときは、${LONGEST_REAL_REPLY_SECONDS}秒以上で OK）`),
    row("deploy しても返事が切れない", whenDeployed(complete), `${ending(last)}、${received.length}/${last.trial.reply_length} 文字。取り損ね ${failures} 回`),
    row("deploy しても、送信は1回", whenDeployed(sends === 1), `${sends} 回`),
  ];
}

export function report(rows, now = new Date()) {
  const time = now.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
  return [
    `実行: ${time} JST`, "",
    markdownRow(["確かめたこと", "結果", "中身"]), markdownRow(["---", "---", "---"]),
    ...rows.map(({ name, ok, detail }) => markdownRow([name, RESULT_LABELS.get(ok), detail])),
  ].join("\n");
}

function hiddenPrompt() {
  const reader = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => { done(); } }), terminal: process.stdin.isTTY === true });
  const lines = reader[Symbol.asyncIterator]();
  return {
    close: () => reader.close(),
    async ask(question) {
      process.stderr.write(question);
      const { value, done } = await lines.next();
      process.stderr.write("\n");
      if (done === true) throw new Error("入力が終わったので中止した。");
      return value;
    },
  };
}

export async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { url: { type: "string" }, email: { type: "string" }, "during-deploy": { type: "boolean" }, help: { type: "boolean" } } });
  if (values.help === true || values.url === undefined || values.email === undefined) {
    console.log(usage);
    return values.help === true ? 0 : 2;
  }
  const connection = connect(values.url);
  const prompt = hiddenPrompt();
  try {
    await signIn(connection, { email: values.email, ask: prompt.ask });
  } finally {
    prompt.close();
  }
  const rows = await (values["during-deploy"] === true ? runDeployCheck(connection) : runChecks(connection));
  console.log(report(rows));
  return rows.every(({ ok }) => ok === true) ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
