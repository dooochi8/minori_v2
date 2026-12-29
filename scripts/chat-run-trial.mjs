#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { markdownRow } from "./markdown-table.mjs";

const LONG_REPLY_SECONDS = 45;
const DEPLOY_REPLY_SECONDS = 240;
const POLL_INTERVAL_MS = 1_000;
const SLACK_MS = 60_000;
const DATABASE_CALLS_LIMIT = 50;
const RUNNING = new Set(["preparing", "writing"]);

const usage = `使い方:
  node scripts/chat-run-trial.mjs --url 開発環境の固定URL --email 運営者のメール [--during-deploy]

Durable Object の小さな実物（HIRANO-872）を、配った先で確かめる。AI は呼ばない。
付けないとき: 約1分。45秒の返事・無人・二重開始・DB の回数・途中の文章・CPU・入口の閉じ方を見る。
--during-deploy: 約4分の返事を始める。「deploy してください」と出たら、別のターミナルで deploy する。
パスワード（と2段階認証のコード）は、起動したあとに聞く。画面に出さず、どこにも残さない。`;

export function connect(url, { fetch: send = fetch } = {}) {
  const origin = new URL(url).origin;
  const cookies = new Map();
  const cookieHeader = () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  async function call(path, { method = "GET", body, anonymous = false } = {}) {
    const response = await send(`${origin}${path}`, {
      method,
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

function trialAt({ call }, id = randomUUID()) {
  const path = `/api/v1/ops/chat-run-trials/${id}`;
  return {
    start: async (seconds, cpuLoad = false) => {
      const response = await call(path, { method: "PUT", body: { seconds, cpu_load: cpuLoad } });
      if (response.status === 404) throw new Error("試しの入口が 404。運営者として登録したアカウントか、開発環境か、deploy 済みかを確かめる。");
      if (response.status !== 200) throw new Error(`試しを始められない（${response.status}）。`);
    },
    partial: async (cursor) => {
      const response = await call(`${path}/partial?cursor=${cursor}`);
      return response.status === 200
        ? { ...(await response.json()), workerVersion: response.headers.get("x-chat-run-worker-version") }
        : { failure: response.status };
    },
  };
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function watch(trial, seconds, { sleep, onPoll = () => {} }) {
  const seen = { received: "", writingDeliveries: 0, failures: 0, workerVersions: new Set(), objectVersions: new Set() };
  for (let waited = 0; waited <= seconds * 1_000 + SLACK_MS; waited += POLL_INTERVAL_MS) {
    const part = await trial.partial(seen.received.length).catch(() => ({ failure: "通信" }));
    if (part.failure === undefined) {
      seen.received += part.text;
      seen.workerVersions.add(part.workerVersion);
      seen.objectVersions.add(part.trial.object_version);
      if (part.status === "writing" && part.text !== "") seen.writingDeliveries += 1;
      if (!RUNNING.has(part.status)) return { ...seen, last: part };
      onPoll(part);
    } else {
      seen.failures += 1;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error("時間内に終わらない。");
}

const ranSeconds = ({ started_at: startedAt, finished_at: finishedAt }) => (Date.parse(finishedAt) - Date.parse(startedAt)) / 1_000;
const row = (name, ok, detail) => ({ name, ok, detail });

export async function runChecks(connection, { sleep = pause } = {}) {
  const [watched, unattended, loaded, refused] = [trialAt(connection), trialAt(connection), trialAt(connection), `/api/v1/ops/chat-run-trials/${randomUUID()}`];
  await Promise.all([...Array.from({ length: 5 }, () => watched.start(LONG_REPLY_SECONDS)), unattended.start(LONG_REPLY_SECONDS), loaded.start(1, true)]);
  const long = await watch(watched, LONG_REPLY_SECONDS, { sleep });
  await watched.start(LONG_REPLY_SECONDS);
  await sleep(5_000);
  const alone = await unattended.partial(0);
  if (alone.failure !== undefined) throw new Error(`無人の返事の結果を読めない（${alone.failure}）。`);
  const heavy = await watch(loaded, 1, { sleep });
  const again = await watched.partial(0);
  const statuses = [
    (await connection.call(refused, { method: "PUT", body: { seconds: 1, cpu_load: false }, anonymous: true })).status,
    (await connection.call(`${refused}/partial?cursor=0`, { anonymous: true })).status,
  ];
  const { trial } = long.last;
  return [
    row("30秒を超える返事が最後まで届く", long.last.status === "succeeded" && long.received.length === trial.reply_length && ranSeconds(trial) > 30,
      `${long.last.status}、${long.received.length}/${trial.reply_length} 文字、${ranSeconds(trial)} 秒`),
    row("取りに来る人がいなくても終わる", alone.status === "succeeded" && alone.trial.written_length === alone.trial.reply_length,
      `${alone.status}、${alone.trial.written_length}/${alone.trial.reply_length} 文字`),
    row("二重に始めても、送信は1回", trial.provider_sends === 1 && again.trial?.provider_sends === 1, `6回始めて、送信 ${again.trial?.provider_sends ?? "不明"} 回`),
    row("1回の起動の DB が50回に収まる", trial.database_calls <= DATABASE_CALLS_LIMIT && long.last.status === "succeeded", `${trial.database_calls} 回呼んで ${long.last.status}`),
    row("書いている間に、途中の文章を返せる", long.writingDeliveries >= 2, `書いている間に ${long.writingDeliveries} 回届いた。取り損ね ${long.failures} 回`),
    row("CPU を約0.1秒使っても止められない", heavy.last.status === "succeeded", heavy.last.status),
    row("ログインなしでは 404", statuses.every((status) => status === 404), statuses.join("・")),
  ];
}

export async function runDeployCheck(connection, { sleep = pause, say = console.log } = {}) {
  const trial = trialAt(connection);
  await trial.start(DEPLOY_REPLY_SECONDS);
  let asked = false;
  const result = await watch(trial, DEPLOY_REPLY_SECONDS, {
    sleep,
    onPoll: ({ status }) => {
      if (asked || status !== "writing") return;
      asked = true;
      say(`返事を書き始めました。いま、別のターミナルで deploy してください（あと約${DEPLOY_REPLY_SECONDS}秒）。`);
    },
  });
  const { last, received, workerVersions, objectVersions, failures } = result;
  const complete = last.status === "succeeded" && received.length === last.trial.reply_length;
  return [
    row("書いている間に deploy が入った", workerVersions.size > 1, `API の版 ${workerVersions.size} 種類、返事を書いた側の版 ${objectVersions.size} 種類`),
    row("deploy しても返事が切れない", complete, `${last.status}、${received.length}/${last.trial.reply_length} 文字。取り損ね ${failures} 回`),
    row("deploy しても、送信は1回", last.trial.provider_sends === 1, `${last.trial.provider_sends} 回`),
  ];
}

export function report(rows, now = new Date()) {
  const time = now.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
  return [
    `実行: ${time} JST`, "",
    markdownRow(["確かめたこと", "結果", "中身"]), markdownRow(["---", "---", "---"]),
    ...rows.map(({ name, ok, detail }) => markdownRow([name, ok ? "OK" : "NG", detail])),
  ].join("\n");
}

function hiddenPrompt() {
  let hidden = false;
  const output = new Writable({ write(chunk, _encoding, done) { if (!hidden) process.stderr.write(chunk); done(); } });
  const reader = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY === true });
  const lines = reader[Symbol.asyncIterator]();
  return {
    close: () => reader.close(),
    async ask(question) {
      process.stderr.write(question);
      hidden = true;
      const { value } = await lines.next();
      hidden = false;
      process.stderr.write("\n");
      return value ?? "";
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
  return rows.every(({ ok }) => ok) ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
