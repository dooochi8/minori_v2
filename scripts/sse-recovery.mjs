import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DISPATCH_HOLD_MAX_MS, controlDispatchHold } from "./dispatch-hold.mjs";
import { startFaultProxy } from "./sse-fault-proxy.mjs";
import { AUTH_RATE_LIMIT_RESET, cleanup, createAccount, launch, loadPlaywright, newRunId, parseArgs, readRun, repositoryRoot } from "./verify-app.mjs";
import { executeLocalD1 } from "./verify-app-d1.mjs";
import { sqlValue as sqlString } from "./sql-literal.mjs";

export const DEFAULT_TRIALS = 10;
export const OFFLINE_MS = 31_000;
export const RELEASE_DELAY_MS = 300;
export const RECOVERY_DEADLINE_MS = 20_000;
export const MANUAL_DEADLINE_MS = 10_000;
export const HOLD_REACHED_TIMEOUT_MS = 15_000;
export const PASS_RATE = 0.95;

const PASS = Object.freeze({ kind: "pass" });

function releasingAfter(trial, fault) {
  trial.releaseLater();
  return fault;
}

export const PATTERNS = Object.freeze([
  {
    id: "right-after-send",
    label: "送信直後",
    description: "実行中に開いた最初の SSE の接続を、応答の前に切る",
    decide: (connection, trial) => connection.index === 0 ? releasingAfter(trial, { kind: "reset-before-response" }) : PASS,
  },
  {
    id: "first-event",
    label: "初期 delta",
    description: "最初の SSE で最初のイベント（accepted）だけ届けて切る",
    decide: (connection, trial) => connection.index === 0 ? releasingAfter(trial, { kind: "reset-after-frames", frames: 1 }) : PASS,
  },
  {
    id: "mid-run",
    label: "途中",
    description: "実行中の再接続（cursor=1）で、応答のヘッダーの後・イベントの前に切る",
    decide: (connection, trial) => connection.index === 1 ? releasingAfter(trial, { kind: "reset-after-frames", frames: 0 }) : PASS,
  },
  {
    id: "before-completed",
    label: "完了直前",
    description: "実行が終わった直後の再接続で、completed のイベントの手前で切る",
    decide: async (connection, trial) => {
      if (connection.index !== 1) return PASS;
      await trial.completeRun();
      return { kind: "reset-after-frames", frames: 0 };
    },
  },
  {
    id: "completed-lost",
    label: "完了イベント受信失敗",
    description: "completed のイベントを半分だけ届けて切る",
    decide: async (connection, trial) => {
      if (connection.index !== 1) return PASS;
      await trial.completeRun();
      return { kind: "reset-mid-terminal" };
    },
  },
  {
    id: "offline-over-30s",
    label: "30秒超の切断",
    description: `最初の SSE の応答を届け終えてから端末をオフラインにし（${OFFLINE_MS / 1000}秒）、その間に実行を終わらせてから戻す`,
    decide: (connection, trial) => connection.index === 0 ? { kind: "pass", after: () => trial.goOffline() } : PASS,
    offline: true,
  },
  {
    id: "cursor-reuse",
    label: "再接続後の cursor 再利用",
    description: "1件届けて切り、cursor=1 の再接続も応答の前に切る。次の再接続も cursor=1 を使うか確かめる",
    decide: (connection, trial) => {
      if (connection.index === 0) return { kind: "reset-after-frames", frames: 1 };
      if (connection.index === 1) return releasingAfter(trial, { kind: "reset-before-response" });
      return PASS;
    },
    checkCursors: true,
  },
]);

export const CONTROL_PATTERN = Object.freeze({
  id: "control",
  label: "切断なし（対照）",
  description: "切らずに同じ手順を回す。結果の数には入れないが、1回でも復元できなければ測定全体を無効にする",
  decide: (connection, trial) => connection.index === 0 ? releasingAfter(trial, PASS) : PASS,
  control: true,
});

export const OFFLINE_FAILURE = "net::ERR_INTERNET_DISCONNECTED";
export const BROWSER_RETRY_WINDOW_MS = 150;

function retriedByBrowser(connections) {
  return connections.some((connection, index) => {
    const next = connections[index + 1];
    return connection.fault === "reset-before-response" && next !== undefined && next.at - (connection.finishedAt ?? connection.at) < BROWSER_RETRY_WINDOW_MS;
  });
}

export function faultApplied(pattern, connections, { offlineMs = null, pageFailures = [], holdExpired = false } = {}) {
  if (holdExpired) return false;
  if (pattern.control) return connections.every((connection) => connection.fault === "pass") && pageFailures.length === 0;
  if (pattern.offline) return offlineMs !== null && offlineMs >= OFFLINE_MS && pageFailures.includes(OFFLINE_FAILURE);
  const faulted = connections.filter((connection) => connection.fault !== null && connection.fault !== "pass");
  return faulted.length > 0
    && faulted.every((connection) => connection.applied === true)
    && pageFailures.length >= faulted.length
    && !retriedByBrowser(connections);
}

export const CURSOR_REUSE_CONNECTIONS = 3;

export function cursorsReused(connections) {
  const received = [];
  let last = 0;
  for (const connection of connections) {
    received.push({ cursor: connection.cursor, expected: last });
    if (connection.cursor !== last) return { ok: false, reached: true, received };
    const delivered = (connection.delivered ?? []).filter((sequence) => Number.isSafeInteger(sequence));
    if (delivered.length > 0) last = delivered.at(-1);
  }
  return { ok: true, reached: connections.length >= CURSOR_REUSE_CONNECTIONS, received };
}

export function summarize(trials) {
  const byPattern = new Map();
  for (const trial of trials) {
    const row = byPattern.get(trial.pattern) ?? { pattern: trial.pattern, label: trial.label, control: trial.control === true, trials: 0, recovered: 0, manualRecovered: 0, invalid: 0, reExecuted: 0, extraRuns: 0, cursorMismatch: 0, cursorNotReached: 0, failures: {} };
    row.trials += 1;
    const failure = trial.error !== undefined ? "試行のエラー" : !trial.faultApplied ? "切断が効かなかった" : trial.recovered ? null : trial.uiState;
    if (!trial.faultApplied) row.invalid += 1;
    if (trial.recovered && trial.faultApplied) row.recovered += 1;
    else if (trial.manualRecovered && trial.faultApplied) row.manualRecovered += 1;
    if (trial.error === undefined && trial.attempts !== 1) row.reExecuted += 1;
    if (trial.error === undefined && trial.newRuns !== 1) row.extraRuns += 1;
    if (trial.cursors?.ok === false) row.cursorMismatch += 1;
    if (trial.cursors?.reached === false) row.cursorNotReached += 1;
    if (failure !== null) row.failures[failure] = (row.failures[failure] ?? 0) + 1;
    byPattern.set(trial.pattern, row);
  }
  const rows = [...byPattern.values()];
  const counted = rows.filter((row) => !row.control);
  const controls = rows.filter((row) => row.control);
  const total = counted.reduce((sum, row) => sum + row.trials, 0);
  const recovered = counted.reduce((sum, row) => sum + row.recovered, 0);
  const withManual = counted.reduce((sum, row) => sum + row.recovered + row.manualRecovered, 0);
  const controlHeld = controls.every((row) => row.recovered === row.trials);
  const clean = rows.every((row) => row.invalid === 0 && row.reExecuted === 0 && row.extraRuns === 0 && row.cursorMismatch === 0 && row.cursorNotReached === 0);
  return {
    rows,
    total,
    recovered,
    withManual,
    controlHeld,
    rate: total === 0 ? 0 : recovered / total,
    passed: total > 0 && recovered / total >= PASS_RATE && controlHeld && clean,
  };
}

function percent(numerator, denominator) {
  return denominator === 0 ? "—" : `${(100 * numerator / denominator).toFixed(1)}%`;
}

export function formatJst(date) {
  return `${new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", dateStyle: "short", timeStyle: "medium" }).format(date)} JST`;
}

export function renderReport({ meta, summary }) {
  const lines = [
    "# T-STREAM-01 SSE 切断からの最終結果の復元（Web、自動の7パターン）",
    "",
    `- 日時：${meta.startedAtJst} 〜 ${meta.finishedAtJst}`,
    `- HEAD：\`${meta.head}\`${meta.dirty ? "（未コミットの変更あり）" : ""}`,
    `- 測定先：${meta.target}`,
    `- 端末：${meta.device}`,
    `- 1パターンの回数：${meta.trials}`,
    `- 実行が終わるまで：切断や接続のきっかけから ${meta.releaseDelayMs}ms 後に、止めていた結果の保存を進める（完了直前・完了イベント受信失敗はその接続の前に終わらせる。30秒超の切断はオフラインの1秒後）`,
    "",
    "| パターン | 回数 | 自動で復元 | 再取得ボタン1回で復元 | 切断が効かなかった | 再実行 | 余分な Run | cursor の不一致（未到達） | 復元できなかったときの画面 |",
    "|---|---|---|---|---|---|---|---|---|",
    ...summary.rows.map((row) => `| ${row.label} | ${row.trials} | ${row.recovered}（${percent(row.recovered, row.trials)}） | ${row.manualRecovered} | ${row.invalid} | ${row.reExecuted} | ${row.extraRuns} | ${row.cursorMismatch}（${row.cursorNotReached}） | ${Object.entries(row.failures).map(([state, count]) => `${state} ×${count}`).join("、") || "—"} |`),
    "",
    `全体（対照を除く ${summary.total} 回）：自動で復元 ${summary.recovered} 回（${percent(summary.recovered, summary.total)}）、再取得ボタンを含めると ${summary.withManual} 回（${percent(summary.withManual, summary.total)}）。${summary.controlHeld ? "" : "対照（切断なし）が復元できない回があり、測定の条件そのものが成り立っていない。"}合格の基準（自動で ${PASS_RATE * 100}% 以上、対照は全回復元、切断が効かなかった回・再実行・余分な Run・cursor の不一致と未到達が0件）：${summary.passed ? "満たす" : "満たさない"}。`,
    "",
    "「自動で復元」は、利用者が何も押さずに、同じ画面が同じ Run の確定した結果本文を表示し、終端後の認可済み GET が `outcome.kind = completed` と結果本文を返したもの。「再取得ボタン1回で復元」は自動で復元できず、画面の再取得ボタンを1回押して表示できたもので、自動の数には入れない。再実行は Attempt が1件でない Run の数、余分な Run は1回の試行で Run が1件より多く（または少なく）できた数。cursor の列は再接続後の cursor 再利用だけで数え、括弧内は2回目の再接続まで進まず確かめられなかった回数。「切断が効かなかった」は、計画した切断が中継で起きなかった回、ページが切断の数だけ通信の失敗を受けなかった回、ブラウザが自分で送り直した回、保留が上限の時間で外れた回（30秒超の切断ではオフラインが続かずページがオフラインの失敗を受けなかった回、対照では切断や失敗が入った回）で、自動の数にも再取得の数にも入れない。中継はすべての応答を `Connection: close` にして接続を使い回させないので、ブラウザが使い回した接続の失敗として自分で送り直すことはない。応答の前の切断は RST、応答の途中の切断は chunked の終端を送らずに接続を閉じる（RST だと届いた frame もブラウザが捨てるため）。",
  ];
  return `${lines.join("\n")}\n`;
}

async function oneValue(run, sql) {
  const [[row]] = await executeLocalD1(run, [sql]);
  return row?.value ?? null;
}

async function waitUntil(check, { timeoutMs, intervalMs = 50, message }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => { setTimeout(resolve, intervalMs); });
  }
  throw new Error(message);
}

async function login(page, user) {
  await page.goto("/login");
  await page.getByLabel("メールアドレス", { exact: true }).fill(user.email);
  await page.getByLabel("パスワード", { exact: true }).fill(user.password);
  const response = page.waitForResponse((candidate) => candidate.url().endsWith("/api/auth/sign-in/email"));
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  const status = (await response).status();
  if (status !== 200) throw new Error(`ログインが ${status} を返した`);
  await page.waitForURL((url) => url.pathname === "/");
}

const MAIL_INPUT = Object.freeze({ original_email: "園庭開放は中止です。振替日は未定です。", reply_points: "了解した。振替日が決まってから案内する。" });

async function acceptRun(page, organizationId) {
  return page.evaluate(async ({ organizationId: id, input }) => {
    const response = await fetch(`/api/v1/organizations/${encodeURIComponent(id)}/ai-runs`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ feature_id: "mail", input, file_ids: [] }),
    });
    return { status: response.status, body: await response.json() };
  }, { organizationId, input: MAIL_INPUT });
}

async function readOutcome(page, runId) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/ai-runs/${encodeURIComponent(id)}`, { credentials: "same-origin" });
    return { status: response.status, body: await response.json() };
  }, runId);
}

const UI_STATES = Object.freeze([
  { state: "結果本文", locator: (page) => page.getByRole("heading", { name: "結果本文", level: 2 }) },
  { state: "接続できない（もう一度取得する）", locator: (page) => page.getByRole("button", { name: "もう一度取得する", exact: true }) },
  { state: "自動の確認を終えた（最新の状態を取得する）", locator: (page) => page.getByRole("button", { name: "最新の状態を取得する", exact: true }) },
]);

async function settledUiState(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const candidate of UI_STATES) {
      if (await candidate.locator(page).isVisible()) return candidate;
    }
    await page.waitForTimeout(100);
  }
  return { state: "期限内に確定しない", locator: null };
}

export function expectedSubject(content) {
  if (typeof content !== "string") return null;
  try {
    const subject = JSON.parse(content)?.subject;
    return typeof subject === "string" && subject !== "" ? subject : null;
  } catch {
    return null;
  }
}

const TEXT_READ_TIMEOUT_MS = 1_000;

async function showsResult(page, outcome) {
  const subject = expectedSubject(outcome.body?.result?.content);
  if (subject === null) return false;
  const section = page.locator("section[aria-labelledby=ai-result-content-title]");
  if (!await section.isVisible()) return false;
  return (await section.textContent({ timeout: TEXT_READ_TIMEOUT_MS }) ?? "").includes(subject);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function runTrial({ run, context, proxy, pattern, organizationId, userId, number, evidenceDirectory, releaseDelayMs }) {
  const page = await context.newPage();
  const pageFailures = [];
  page.on("requestfailed", (request) => {
    if (/\/api\/v1\/ai-runs\/[^/]+\/events/u.test(new URL(request.url()).pathname)) pageFailures.push(request.failure()?.errorText ?? "unknown");
  });
  const runsBefore = await oneValue(run, `SELECT COUNT(*) AS value FROM ai_runs WHERE user_id = ${sqlString(userId)};`);
  const { expired: expiredBefore } = await controlDispatchHold(run, "hold");
  let released = false;
  let offline = null;
  const release = async () => {
    if (released) return;
    await controlDispatchHold(run, "release");
    released = true;
  };
  let runId = null;
  const isTerminal = async () => ["succeeded", "failed", "cancelled"].includes(await oneValue(run, `SELECT status AS value FROM ai_runs WHERE id = ${sqlString(runId)};`));
  const pending = [];
  const trial = {
    releaseLater: () => { pending.push(sleep(releaseDelayMs).then(release)); },
    completeRun: async () => {
      await release();
      await waitUntil(isTerminal, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: `Run ${runId} が保留を外しても終わらない` });
    },
    goOffline: () => {
      offline ??= (async () => {
        await context.setOffline(true);
        const wentOffline = Date.now();
        await sleep(1_000);
        await trial.completeRun();
        await sleep(Math.max(0, OFFLINE_MS - (Date.now() - wentOffline)));
        await context.setOffline(false);
        return Date.now() - wentOffline;
      })();
      offline.catch(() => undefined);
    },
  };
  proxy.setDecider((connection) => connection.runId === runId ? pattern.decide(connection, trial) : PASS);
  const startedAt = Date.now();
  try {
    await page.goto("/runs");
    const accepted = await acceptRun(page, organizationId);
    if (accepted.status !== 202) throw new Error(`実行の受付が ${accepted.status} を返した: ${JSON.stringify(accepted.body)}`);
    runId = accepted.body.run_id;
    await controlDispatchHold(run, "hold", runId);
    await waitUntil(async () => (await controlDispatchHold(run)).waiting[runId] === 1, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: `Run ${runId} の dispatch が結果の保存の手前で止まらない（保留が効いていない）` });
    if (await isTerminal()) throw new Error(`Run ${runId} が保留中に終わった（保留が効いていない）`);
    await page.goto(`/runs/${encodeURIComponent(runId)}?organizationId=${encodeURIComponent(organizationId)}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    if (pattern.offline) await waitUntil(() => offline !== null, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: "最初の SSE の応答が届かないのでオフラインにできない" });
    const offlineMs = offline === null ? null : await offline;
    const first = await settledUiState(page, RECOVERY_DEADLINE_MS);
    await Promise.all(pending);
    await release();
    await waitUntil(isTerminal, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: `Run ${runId} が終わらない` });
    const outcome = await readOutcome(page, runId);
    const outcomeCompleted = outcome.status === 200 && outcome.body?.outcome?.kind === "completed" && typeof outcome.body?.result?.content === "string";
    const recovered = first.state === "結果本文" && outcomeCompleted && await showsResult(page, outcome);
    let manualRecovered = false;
    if (!recovered && first.locator !== null && first.state !== "結果本文") {
      await first.locator(page).click();
      const second = await settledUiState(page, MANUAL_DEADLINE_MS);
      manualRecovered = second.state === "結果本文" && outcomeCompleted && await showsResult(page, outcome);
    }
    if (!recovered) await page.screenshot({ path: path.join(evidenceDirectory, `${pattern.id}-${String(number).padStart(2, "0")}.png`), fullPage: true });
    const connections = proxy.connections(runId);
    const holdExpired = (await controlDispatchHold(run)).expired !== expiredBefore;
    return {
      pattern: pattern.id,
      label: pattern.label,
      control: pattern.control === true,
      number,
      runId,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      faultApplied: faultApplied(pattern, connections, { offlineMs, pageFailures, holdExpired }),
      holdExpired,
      recovered,
      manualRecovered,
      uiState: first.state,
      outcome: outcome.body?.outcome ?? null,
      outcomeCompleted,
      attempts: await oneValue(run, `SELECT COUNT(*) AS value FROM ai_attempts WHERE run_id = ${sqlString(runId)};`),
      newRuns: await oneValue(run, `SELECT COUNT(*) AS value FROM ai_runs WHERE user_id = ${sqlString(userId)};`) - runsBefore,
      pageFailures,
      connections: connections.map(({ index, cursor, fault, applied, status, delivered, at, finishedAt, error }) => ({ index, cursor, fault, applied, status, delivered, atMs: at - startedAt, ...(finishedAt ? { finishedAtMs: finishedAt - startedAt } : {}), ...(error ? { error } : {}) })),
      ...(pattern.checkCursors ? { cursors: cursorsReused(connections) } : {}),
      ...(offlineMs === null ? {} : { offlineMs }),
    };
  } finally {
    await Promise.allSettled(pending);
    await release().catch(() => undefined);
    await context.setOffline(false);
    await page.close();
  }
}

function selectedPatterns(value) {
  if (value === undefined) return [...PATTERNS, CONTROL_PATTERN];
  const ids = String(value).split(",").map((id) => id.trim()).filter(Boolean);
  const known = [...PATTERNS, CONTROL_PATTERN];
  return ids.map((id) => {
    const found = known.find((pattern) => pattern.id === id);
    if (found === undefined) throw new Error(`--patterns の ${id} はない。${known.map((pattern) => pattern.id).join("、")} から選ぶ。`);
    return found;
  });
}

function parseReleaseDelay(value) {
  const delay = Number(value ?? RELEASE_DELAY_MS);
  if (!Number.isSafeInteger(delay) || delay < 0 || delay > 60_000) throw new Error(`--release-delay-ms は 0〜60000 の整数にする: ${value}`);
  return delay;
}

function parseTrials(value) {
  const trials = Number(value ?? DEFAULT_TRIALS);
  if (!Number.isSafeInteger(trials) || trials < 1 || trials > 100) throw new Error(`--trials は 1〜100 の整数にする: ${value}`);
  return trials;
}

export async function measure(options) {
  const patterns = selectedPatterns(options.patterns);
  const trials = parseTrials(options.trials);
  const releaseDelayMs = parseReleaseDelay(options["release-delay-ms"]);
  const ownRun = options["run-id"] === undefined;
  const runId = options["run-id"] ?? `${newRunId()}-sse`;
  if (ownRun) await launch({ "run-id": runId, synthetic: true, ...(options["api-port"] ? { "api-port": options["api-port"] } : {}), ...(options["web-port"] ? { "web-port": options["web-port"] } : {}) });
  const run = await readRun(runId);
  if (!run.synthetic) throw new Error("合成モード（`launch --synthetic`）の run だけで測る。実 Provider を呼ばないため。");
  const evidenceDirectory = path.join(run.evidenceDirectory, `${newRunId()}-sse-recovery`);
  await mkdir(evidenceDirectory, { recursive: true });
  let decider = () => PASS;
  const proxy = await startFaultProxy({ decide: (connection) => decider(connection) });
  proxy.setDecider = (next) => { decider = next; };
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ proxy: { server: proxy.origin } });
  const started = new Date();
  const results = [];
  try {
    const context = await browser.newContext({ baseURL: run.webOrigin, viewport: { width: 1280, height: 900 }, locale: "ja-JP", timezoneId: "Asia/Tokyo" });
    await context.addInitScript(() => { sessionStorage.setItem("minori:launch-intro-session", "1"); });
    await executeLocalD1(run, [AUTH_RATE_LIMIT_RESET]);
    const user = await createAccount(run, { verified: true, garden: "検証SSE園", role: "owner" });
    const [[account]] = await executeLocalD1(run, [`SELECT id FROM user WHERE email = ${sqlString(user.email)};`]);
    const loginPage = await context.newPage();
    await login(loginPage, user);
    await loginPage.close();
    for (const pattern of patterns) {
      for (let number = 1; number <= trials; number += 1) {
        const result = await runTrial({ run, context, proxy, pattern, organizationId: user.garden.organizationId, userId: account.id, number, evidenceDirectory, releaseDelayMs })
          .catch((error) => ({ pattern: pattern.id, label: pattern.label, control: pattern.control === true, number, error: error.stack ?? String(error), faultApplied: false, recovered: false, manualRecovered: false, uiState: "試行のエラー", durationMs: null }));
        results.push(result);
        console.log(`${pattern.label} ${number}/${trials}: ${result.recovered ? "自動で復元" : result.manualRecovered ? "再取得で復元" : "復元できない"}（${result.uiState}、${result.durationMs}ms）`);
      }
    }
    const summary = summarize(results);
    const meta = {
      startedAtJst: formatJst(started),
      finishedAtJst: formatJst(new Date()),
      head: run.git.head,
      dirty: run.git.dirty,
      target: `ローカルの合成モード（${run.webOrigin}、wrangler dev＋ローカル D1、合成 Provider）。開発環境の固定 URL ではない`,
      device: `${os.type()} ${os.release()}、Chromium ${browser.version()}（Playwright、1280×900）`,
      trials,
      releaseDelayMs,
    };
    const report = renderReport({ meta, summary });
    await writeFile(path.join(evidenceDirectory, "results.json"), `${JSON.stringify({ meta, summary, trials: results }, null, 2)}\n`);
    await writeFile(path.join(evidenceDirectory, "report.md"), report);
    console.log(`\n${report}`);
    console.log(`証跡：${path.relative(repositoryRoot, evidenceDirectory)}/`);
    if (!summary.passed) process.exitCode = 1;
    return { summary, evidenceDirectory };
  } finally {
    await controlDispatchHold(run, "release").catch((error) => { console.error(`保留を外せなかった（${error.message}）。\`node scripts/sse-recovery.mjs\` の run を cleanup するか、保留は ${DISPATCH_HOLD_MAX_MS / 1000} 秒で自然に外れる`); });
    await browser.close();
    await proxy.close();
    if (ownRun) await cleanup({ "run-id": runId });
  }
}

const HELP = `使い方: node scripts/sse-recovery.mjs [--run-id ID] [--trials ${DEFAULT_TRIALS}] [--patterns ${[...PATTERNS, CONTROL_PATTERN].map((pattern) => pattern.id).join(",")}] [--release-delay-ms ${RELEASE_DELAY_MS}]

T-STREAM-01 の Web で自動で回せる7パターン（送信直後・初期 delta・途中・完了直前・完了イベント受信失敗・30秒超の切断・再接続後の cursor 再利用）と対照（切断なし）を、それぞれ --trials 回くり返す。
--run-id を省くと合成モードで launch し、終わったら cleanup する。--run-id は \`launch --synthetic\` の run だけを受ける（実 Provider を呼ばない）。
ブラウザは中継（proxy）を通して開き、中継が /api/v1/ai-runs/<id>/events の接続を TCP の接続ごと切る（応答の前は RST、途中は chunked の終端なしで閉じる）。中継はすべての応答を Connection: close にし、ブラウザ自身の送り直しを起こさない。実行は合成の Worker の dispatch を結果の保存の手前で止め（scripts/dispatch-hold.mjs）、実行中に画面を開く。--release-delay-ms は切断などのきっかけから結果の保存を進めるまでの時間で、実 Provider の待ち時間に近づけるときに延ばす。
自動で ${PASS_RATE * 100}% 以上復元し、対照（切断なし）が全回復元し、切断が効かなかった回・試行のエラー・再実行・余分な Run・cursor の不一致と未到達が0件なら終了コード 0、そうでなければ 1。切断が効いたかは、中継で計画どおり切れたこと、ページが切断の数だけ通信の失敗を受けたこと、ブラウザが自分で送り直していないこと（30秒超の切断はオフラインが ${OFFLINE_MS / 1000} 秒続き、ページが ${OFFLINE_FAILURE} を受けたこと）、保留が上限の時間で外れていないことで見る。証跡（results.json・report.md・復元できなかった画面）は run の evidence に残す。`;

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { options } = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
  } else {
    measure(options).catch((error) => {
      console.error(error.stack ?? String(error));
      process.exitCode = 1;
    });
  }
}
