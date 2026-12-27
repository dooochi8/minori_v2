import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DISPATCH_HOLD_MAX_MS, readDispatchHold, setDispatchHold } from "./dispatch-hold.mjs";
import { CUT_AFTER_DATA_MS, RUN_EVENTS_PATH, startFaultProxy } from "./sse-fault-proxy.mjs";
import {
  AUTH_RATE_LIMIT_RESET,
  DEFAULT_INITIAL_SESSION_STORAGE,
  cleanup,
  createAccount,
  launch,
  loadPlaywright,
  newRunId,
  parseArgs,
  readRun,
  repositoryRoot,
  seedSessionStorage,
  submitLogin,
  waitForSignedInHome,
} from "./verify-app.mjs";
import { executeLocalD1 } from "./verify-app-d1.mjs";
import { sql } from "./sql-literal.mjs";

export const DEFAULT_TRIALS = 10;
export const OFFLINE_MS = 31_000;
export const RELEASE_DELAY_MS = 300;
export const RECOVERY_DEADLINE_MS = 20_000;
export const MANUAL_DEADLINE_MS = 10_000;
export const HOLD_REACHED_TIMEOUT_MS = 15_000;
export const PASS_RATE = 0.95;
export const OFFLINE_FAILURE = "net::ERR_INTERNET_DISCONNECTED";
export const ABORTED_FAILURE = "net::ERR_ABORTED";
export const CURSOR_REUSE_CONNECTIONS = 3;

const PASS = Object.freeze({ kind: "pass" });

function releasingAfter(trial, fault) {
  trial.releaseLater();
  return fault;
}

async function completingFirst(trial, fault) {
  await trial.completeRun();
  return fault;
}

export const PATTERNS = Object.freeze([
  {
    id: "right-after-send",
    label: "送信直後",
    description: "実行中に開いた最初の SSE の接続を、応答の前に切る",
    check: "faults",
    decide: (connection, trial) => connection.index === 0 ? releasingAfter(trial, { kind: "reset-before-response" }) : PASS,
  },
  {
    id: "first-event",
    label: "初期 delta",
    description: "最初の SSE で最初のイベント（accepted）だけ届けて切る",
    check: "faults",
    decide: (connection, trial) => connection.index === 0 ? releasingAfter(trial, { kind: "reset-after-frames", frames: 1 }) : PASS,
  },
  {
    id: "mid-run",
    label: "途中",
    description: "実行中の再接続（cursor=1）で、応答のヘッダーの後・イベントの前に切る",
    check: "faults",
    decide: (connection, trial) => connection.index === 1 ? releasingAfter(trial, { kind: "reset-after-frames", frames: 0 }) : PASS,
  },
  {
    id: "before-completed",
    label: "完了直前",
    description: "実行が終わった直後の再接続で、completed のイベントの手前で切る",
    check: "faults",
    decide: (connection, trial) => connection.index === 1 ? completingFirst(trial, { kind: "reset-after-frames", frames: 0 }) : PASS,
  },
  {
    id: "completed-lost",
    label: "完了イベント受信失敗",
    description: "completed のイベントを半分だけ届けて切る",
    check: "faults",
    decide: (connection, trial) => connection.index === 1 ? completingFirst(trial, { kind: "reset-mid-terminal" }) : PASS,
  },
  {
    id: "offline-over-30s",
    label: "30秒超の切断",
    description: `最初の SSE の応答を届け終えてから端末をオフラインにし（${OFFLINE_MS / 1000}秒）、その間に実行を終わらせてから戻す`,
    check: "offline",
    decide: (connection, trial) => connection.index === 0 ? { kind: "pass", after: () => trial.goOffline() } : PASS,
  },
  {
    id: "cursor-reuse",
    label: "再接続後の cursor 再利用",
    description: "1件届けて切り、cursor=1 の再接続も応答の前に切る。次の再接続も cursor=1 を使うか確かめる",
    check: "cursors",
    decide: (connection, trial) => {
      if (connection.index === 0) return { kind: "reset-after-frames", frames: 1 };
      if (connection.index === 1) return releasingAfter(trial, { kind: "reset-before-response" });
      return PASS;
    },
  },
]);

export const CONTROL_PATTERN = Object.freeze({
  id: "control",
  label: "切断なし（対照）",
  description: "切らずに同じ手順を回す。結果の数には入れないが、1回でも復元できなければ測定全体を無効にする",
  check: "control",
  decide: (connection, trial) => connection.index === 0 ? releasingAfter(trial, PASS) : PASS,
});

export const ALL_PATTERNS = Object.freeze([...PATTERNS, CONTROL_PATTERN]);

export const DEFINITIONS = Object.freeze({
  recovered: "「自動で復元」は、利用者が何も押さずに、同じ画面（URL が開いた Run の詳細のまま）が同じ Run の確定した結果本文を表示し、終端後の認可済み GET が `outcome.kind = completed` と結果本文を返したもの。",
  rate: "行ごとの割合の分母は、切断が効かなかった回と試行のエラーを除いた回数。全体の割合の分母は対照を除く全回数（効かなかった回も復元できなかったものとして数える）。",
  manual: "「再取得ボタン1回で復元」は自動で復元できず、画面の再取得ボタンを1回押して表示できたもので、自動の数には入れない。",
  counts: "再実行は Attempt が1件でない Run の数、余分な Run は1回の試行で Run が1件より多く（または少なく）できた数。cursor の列は再接続後の cursor 再利用だけで数え、括弧内は2回目の再接続まで進まず確かめられなかった回数。切断が効いたかと cursor は、再取得ボタンを押す前の接続と失敗だけで見る。中継の判断や接続で例外が起きた回は試行のエラーにする。",
  invalid: `「切断が効かなかった」は、計画した切断が中継で起きなかった回、ページが切った接続と同じ cursor の通信の失敗を受けなかった回（ブラウザが自分で送り直すと失敗が見えないのでここに入る）、保留が上限の ${DISPATCH_HOLD_MAX_MS / 1000} 秒で外れた回（30秒超の切断ではオフラインが ${OFFLINE_MS / 1000} 秒続かなかった回かページが ${OFFLINE_FAILURE} を受けなかった回、対照では切断や失敗が入った回）で、自動の数にも再取得の数にも入れない。ページを閉じるときの ${ABORTED_FAILURE} は数えない。`,
  transport: `中継はすべての応答を \`Connection: close\` にして接続を使い回させないので、ブラウザが使い回した接続の失敗として自分で送り直すことはない。応答の前の切断は RST、応答の途中の切断は chunked の終端を送らずに接続を閉じる（RST だと届いた frame もブラウザが捨てるため）。閉じるのは最後の書き込みから ${CUT_AFTER_DATA_MS}ms 後にする（データの直後の FIN でも、Chromium が届いたバイトをページに渡さずに捨てることがあるため）。`,
});

const PASS_CRITERIA = `7パターンと対照をそれぞれ ${DEFAULT_TRIALS} 回以上回し、自動で ${PASS_RATE * 100}% 以上、対照は1行以上あって全回復元、切断が効かなかった回・試行のエラー・再実行・余分な Run・cursor の不一致と未到達が0件`;

const faulted = (connections) => connections.filter((connection) => connection.fault !== null && connection.fault !== "pass");

export function countedFailures(pageFailures) {
  return pageFailures.filter((failure) => failure.error !== ABORTED_FAILURE);
}

function countByCursor(entries) {
  const counts = new Map();
  for (const entry of entries) counts.set(entry.cursor, (counts.get(entry.cursor) ?? 0) + 1);
  return counts;
}

function failuresMatchCuts(cuts, failures) {
  const failuresByCursor = countByCursor(failures);
  return [...countByCursor(cuts)].every(([cursor, count]) => (failuresByCursor.get(cursor) ?? 0) >= count);
}

function cutsDelivered(connections, failures) {
  const cuts = faulted(connections);
  return cuts.length > 0 && cuts.every((connection) => connection.applied === true) && failuresMatchCuts(cuts, failures);
}

const FAULT_CHECKS = Object.freeze({
  control: (connections, { failures }) => connections.length > 0 && faulted(connections).length === 0 && failures.length === 0,
  offline: (connections, { failures, offlineMs }) => offlineMs !== null && offlineMs >= OFFLINE_MS && failures.some((failure) => failure.error === OFFLINE_FAILURE),
  faults: (connections, { failures }) => cutsDelivered(connections, failures),
  cursors: (connections, { failures }) => cutsDelivered(connections, failures),
});

export function faultApplied(pattern, connections, { offlineMs = null, pageFailures = [], holdExpired = false } = {}) {
  if (holdExpired) return false;
  return FAULT_CHECKS[pattern.check](connections, { failures: countedFailures(pageFailures), offlineMs });
}

export function cursorsReused(connections) {
  const received = [];
  let last = 0;
  for (const connection of connections) {
    received.push({ cursor: connection.cursor, expected: last });
    if (connection.cursor !== last) return { ok: false, reached: true, received };
    const delivered = connection.delivered.filter((sequence) => Number.isSafeInteger(sequence));
    if (delivered.length > 0) last = delivered.at(-1);
  }
  return { ok: true, reached: connections.length >= CURSOR_REUSE_CONNECTIONS, received };
}

function emptyRow(trial) {
  return { pattern: trial.pattern, label: trial.label, control: trial.control, trials: 0, recovered: 0, manualRecovered: 0, invalid: 0, errors: 0, reExecuted: 0, extraRuns: 0, cursorMismatch: 0, cursorNotReached: 0, failures: {} };
}

function failureOf(trial) {
  if (trial.kind === "error") return "試行のエラー";
  if (!trial.faultApplied) return "切断が効かなかった";
  return trial.recovered ? null : trial.uiState;
}

function addTrial(row, trial) {
  row.trials += 1;
  const failure = failureOf(trial);
  if (failure !== null) row.failures[failure] = (row.failures[failure] ?? 0) + 1;
  if (trial.kind === "error") {
    row.errors += 1;
    return;
  }
  if (!trial.faultApplied) row.invalid += 1;
  else if (trial.recovered) row.recovered += 1;
  else if (trial.manualRecovered) row.manualRecovered += 1;
  if (trial.attempts !== 1) row.reExecuted += 1;
  if (trial.newRuns !== 1) row.extraRuns += 1;
  if (trial.cursors?.ok === false) row.cursorMismatch += 1;
  if (trial.cursors?.reached === false) row.cursorNotReached += 1;
}

export function coversAllPatterns(rows, trials = DEFAULT_TRIALS) {
  return [...PATTERNS, CONTROL_PATTERN].every((pattern) => rows.some((row) => row.pattern === pattern.id && row.trials >= trials));
}

const isClean = (row) => row.invalid === 0 && row.errors === 0 && row.reExecuted === 0 && row.extraRuns === 0 && row.cursorMismatch === 0 && row.cursorNotReached === 0;

export function summarize(trials) {
  const byPattern = new Map();
  for (const trial of trials) {
    const row = byPattern.get(trial.pattern) ?? emptyRow(trial);
    addTrial(row, trial);
    byPattern.set(trial.pattern, row);
  }
  const rows = [...byPattern.values()];
  const counted = rows.filter((row) => !row.control);
  const controls = rows.filter((row) => row.control);
  const total = counted.reduce((sum, row) => sum + row.trials, 0);
  const recovered = counted.reduce((sum, row) => sum + row.recovered, 0);
  const withManual = counted.reduce((sum, row) => sum + row.recovered + row.manualRecovered, 0);
  const controlHeld = controls.length > 0 && controls.every((row) => row.recovered === row.trials);
  const rate = total === 0 ? 0 : recovered / total;
  const complete = coversAllPatterns(rows);
  return { rows, total, recovered, withManual, controlHeld, rate, complete, passed: complete && rate >= PASS_RATE && controlHeld && rows.every(isClean) };
}

function percent(numerator, denominator) {
  return denominator === 0 ? "—" : `${(100 * numerator / denominator).toFixed(1)}%`;
}

export function formatJst(date) {
  return `${new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", dateStyle: "short", timeStyle: "medium" }).format(date)} JST`;
}

function controlNote(summary) {
  if (summary.rows.every((row) => !row.control)) return "対照（切断なし）を回していないので、測定の条件が成り立つか確かめていない。";
  return summary.controlHeld ? "" : "対照（切断なし）が復元できない回があり、測定の条件そのものが成り立っていない。";
}

function verdict(summary) {
  if (!summary.complete) return "部分測定なので判定しない";
  return summary.passed ? "満たす" : "満たさない";
}

const validTrials = (row) => row.trials - row.invalid - row.errors;

function renderRow(row) {
  const failures = Object.entries(row.failures).map(([state, count]) => `${state} ×${count}`).join("、") || "—";
  return `| ${row.label} | ${row.trials} | ${row.recovered}（${percent(row.recovered, validTrials(row))}） | ${row.manualRecovered} | ${row.invalid} | ${row.errors} | ${row.reExecuted} | ${row.extraRuns} | ${row.cursorMismatch}（${row.cursorNotReached}） | ${failures} |`;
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
    "| パターン | 回数 | 自動で復元 | 再取得ボタン1回で復元 | 切断が効かなかった | 試行のエラー | 再実行 | 余分な Run | cursor の不一致（未到達） | 自動で復元できなかった理由・画面 |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...summary.rows.map(renderRow),
    "",
    `全体（対照を除く ${summary.total} 回）：自動で復元 ${summary.recovered} 回（${percent(summary.recovered, summary.total)}）、再取得ボタンを含めると ${summary.withManual} 回（${percent(summary.withManual, summary.total)}）。${controlNote(summary)}合格の基準（${PASS_CRITERIA}）：${verdict(summary)}。`,
    "",
    Object.values(DEFINITIONS).join(""),
  ];
  return `${lines.join("\n")}\n`;
}

async function oneValue(run, statement) {
  const [[row]] = await executeLocalD1(run, [statement]);
  return row?.value ?? null;
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function waitUntil(check, { timeoutMs, intervalMs = 50, message }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(intervalMs);
  }
  throw new Error(message);
}

async function signIn(context, user) {
  const page = await context.newPage();
  try {
    const status = await submitLogin(page, user);
    if (status !== 200) throw new Error(`ログインが ${status} を返した`);
    await waitForSignedInHome(page);
  } finally {
    await page.close();
  }
}

const MAIL_INPUT = Object.freeze({ original_email: "園庭開放は中止です。振替日は未定です。", reply_points: "了解した。振替日が決まってから案内する。" });

function acceptRun(page, organizationId) {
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

function readOutcome(page, runId) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/ai-runs/${encodeURIComponent(id)}`, { credentials: "same-origin" });
    return { status: response.status, body: await response.json() };
  }, runId);
}

const RESULT_STATE = "結果本文";
const UNSETTLED_STATE = "期限内に確定しない";

const UI_STATES = Object.freeze([
  { state: RESULT_STATE, retry: false, locator: (page) => page.getByRole("heading", { name: "結果本文", level: 2 }) },
  { state: "接続できない（もう一度取得する）", retry: true, locator: (page) => page.getByRole("button", { name: "もう一度取得する", exact: true }) },
  { state: "自動の確認を終えた（最新の状態を取得する）", retry: true, locator: (page) => page.getByRole("button", { name: "最新の状態を取得する", exact: true }) },
]);

async function settledUiState(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const candidate of UI_STATES) {
      if (await candidate.locator(page).isVisible()) return candidate;
    }
    await page.waitForTimeout(100);
  }
  return { state: UNSETTLED_STATE, retry: false, locator: null };
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

export function expectedSubject(content) {
  if (typeof content !== "string") return null;
  const parsed = parseJson(content);
  const subject = parsed.ok ? parsed.value?.subject : null;
  return typeof subject === "string" && subject !== "" ? subject : null;
}

const TEXT_READ_TIMEOUT_MS = 1_000;

async function showsResult(page, outcome, runPath) {
  if (new URL(page.url()).pathname !== runPath) return false;
  const subject = expectedSubject(outcome.body?.result?.content);
  if (subject === null) return false;
  const section = page.locator("section[aria-labelledby=ai-result-content-title]");
  if (!await section.isVisible()) return false;
  return (await section.textContent({ timeout: TEXT_READ_TIMEOUT_MS }) ?? "").includes(subject);
}

export function eventsCursor(url) {
  const { pathname, searchParams } = new URL(url);
  if (!RUN_EVENTS_PATH.test(pathname)) return null;
  const cursor = Number(searchParams.get("cursor") ?? 0);
  return Number.isSafeInteger(cursor) ? cursor : null;
}

function watchEventFailures(page) {
  const failures = [];
  page.on("requestfailed", (request) => {
    const cursor = eventsCursor(request.url());
    if (cursor !== null) failures.push({ cursor, error: request.failure()?.errorText ?? "unknown" });
  });
  return failures;
}

const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled"]);

function createTrialControl({ run, context, releaseDelayMs }) {
  const pending = [];
  let runId = null;
  let released = false;
  let offline = null;
  const isTerminal = async () => TERMINAL_STATUSES.has(await oneValue(run, sql`SELECT status AS value FROM ai_runs WHERE id = ${runId};`));
  const release = async () => {
    if (released) return;
    await setDispatchHold(run, { action: "release" });
    released = true;
  };
  const completeRun = async () => {
    await release();
    await waitUntil(isTerminal, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: `Run ${runId} が保留を外しても終わらない` });
  };
  const offlineWindow = async () => {
    await context.setOffline(true);
    const wentOffline = Date.now();
    try {
      await sleep(1_000);
      await completeRun();
      await sleep(Math.max(0, OFFLINE_MS - (Date.now() - wentOffline)));
    } finally {
      await context.setOffline(false);
    }
    return Date.now() - wentOffline;
  };
  return {
    runId: () => runId,
    accepted: (id) => { runId = id; },
    isTerminal,
    completeRun,
    releaseLater: () => { pending.push(sleep(releaseDelayMs).then(release)); },
    goOffline: () => { offline ??= offlineWindow(); },
    offline: () => offline,
    async settle() {
      await Promise.all(pending);
      await completeRun();
    },
    async dispose() {
      await Promise.allSettled([...pending, ...(offline === null ? [] : [offline])]);
      await release().catch(() => undefined);
      await context.setOffline(false);
    },
  };
}

async function startHeldRun(run, page, organizationId, control) {
  await page.goto("/runs");
  const accepted = await acceptRun(page, organizationId);
  if (accepted.status !== 202) throw new Error(`実行の受付が ${accepted.status} を返した: ${JSON.stringify(accepted.body)}`);
  const runId = accepted.body.run_id;
  control.accepted(runId);
  await setDispatchHold(run, { action: "hold", runId });
  await waitUntil(async () => ((await readDispatchHold(run)).waiting[runId] ?? 0) >= 1, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: `Run ${runId} の dispatch が結果の保存の手前で止まらない（保留が効いていない）` });
  if (await control.isTerminal()) throw new Error(`Run ${runId} が保留中に終わった（保留が効いていない）`);
  return runId;
}

export const MISMATCHED_STATE = "結果本文が Run の結果と合わない";

async function observeRecovery(page, outcome, first, runPath) {
  const completed = outcome.status === 200 && outcome.body?.outcome?.kind === "completed" && typeof outcome.body?.result?.content === "string";
  const shows = () => completed && showsResult(page, outcome, runPath);
  if (first.state === RESULT_STATE) {
    const recovered = await shows();
    return { completed, recovered, manualRecovered: false, uiState: recovered ? RESULT_STATE : MISMATCHED_STATE };
  }
  if (!first.retry) return { completed, recovered: false, manualRecovered: false, uiState: first.state };
  await first.locator(page).click();
  const second = await settledUiState(page, MANUAL_DEADLINE_MS);
  return { completed, recovered: false, manualRecovered: second.state === RESULT_STATE && await shows(), uiState: first.state };
}

function connectionRecord(connection, startedAt) {
  const { index, cursor, fault, applied, status, delivered, at, finishedAt, error, aborted } = connection;
  return { index, cursor, fault, applied, status, delivered, atMs: at - startedAt, ...(finishedAt === undefined ? {} : { finishedAtMs: finishedAt - startedAt }), ...(error === undefined ? {} : { error }), ...(aborted ? { aborted } : {}) };
}

function throwOnProxyErrors(connections) {
  const failed = connections.find((connection) => connection.error !== undefined);
  if (failed !== undefined) throw new Error(`中継の ${failed.index} 番目の接続（cursor=${failed.cursor}）で例外: ${failed.error}`);
}

async function runTrial({ run, context, proxy, pattern, account, number, evidenceDirectory, releaseDelayMs }) {
  const page = await context.newPage();
  const control = createTrialControl({ run, context, releaseDelayMs });
  try {
    const pageFailures = watchEventFailures(page);
    const countRuns = () => oneValue(run, sql`SELECT COUNT(*) AS value FROM ai_runs WHERE user_id = ${account.userId};`);
    const runsBefore = await countRuns();
    const { expired: expiredBefore } = await setDispatchHold(run, { action: "hold" });
    proxy.setDecider((connection) => connection.runId === control.runId() ? pattern.decide(connection, control) : PASS);
    const startedAt = Date.now();
    const runId = await startHeldRun(run, page, account.organizationId, control);
    const runPath = `/runs/${encodeURIComponent(runId)}`;
    await page.goto(`${runPath}?organizationId=${encodeURIComponent(account.organizationId)}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    if (pattern.check === "offline") await waitUntil(() => control.offline() !== null, { timeoutMs: HOLD_REACHED_TIMEOUT_MS, message: "最初の SSE の応答が届かないのでオフラインにできない" });
    const offlineMs = control.offline() === null ? null : await control.offline();
    const first = await settledUiState(page, RECOVERY_DEADLINE_MS);
    await control.settle();
    const connections = [...proxy.connections(runId)];
    const failuresBeforeRetry = [...pageFailures];
    throwOnProxyErrors(connections);
    const outcome = await readOutcome(page, runId);
    const observed = await observeRecovery(page, outcome, first, runPath);
    if (!observed.recovered) await page.screenshot({ path: path.join(evidenceDirectory, `${pattern.id}-${String(number).padStart(2, "0")}.png`), fullPage: true });
    const allConnections = proxy.connections(runId);
    throwOnProxyErrors(allConnections);
    const holdExpired = (await readDispatchHold(run)).expired !== expiredBefore;
    return {
      kind: "measured",
      pattern: pattern.id,
      label: pattern.label,
      control: pattern.check === "control",
      number,
      runId,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      faultApplied: faultApplied(pattern, connections, { offlineMs, pageFailures: failuresBeforeRetry, holdExpired }),
      holdExpired,
      recovered: observed.recovered,
      manualRecovered: observed.manualRecovered,
      uiState: observed.uiState,
      outcome: outcome.body?.outcome ?? null,
      outcomeCompleted: observed.completed,
      attempts: await oneValue(run, sql`SELECT COUNT(*) AS value FROM ai_attempts WHERE run_id = ${runId};`),
      newRuns: await countRuns() - runsBefore,
      pageFailures,
      connections: allConnections.map((connection) => connectionRecord(connection, startedAt)),
      connectionsBeforeRetry: connections.length,
      ...(pattern.check === "cursors" ? { cursors: cursorsReused(connections) } : {}),
      ...(offlineMs === null ? {} : { offlineMs }),
    };
  } finally {
    await control.dispose();
    await page.close();
  }
}

function erroredTrial(pattern, number, error, startedAt) {
  return { kind: "error", pattern: pattern.id, label: pattern.label, control: pattern.check === "control", number, error: error.stack ?? String(error), uiState: "試行のエラー", durationMs: Date.now() - startedAt };
}

function trialLine(pattern, number, trials, result) {
  const verdict = result.kind === "error" ? "試行のエラー" : result.recovered ? "自動で復元" : result.manualRecovered ? "再取得で復元" : "復元できない";
  return `${pattern.label} ${number}/${trials}: ${verdict}（${result.uiState}、${result.durationMs}ms）`;
}

export function selectedPatterns(value) {
  if (value === undefined) return [...ALL_PATTERNS];
  const ids = String(value).split(",").map((id) => id.trim()).filter(Boolean);
  return ids.map((id) => {
    const found = ALL_PATTERNS.find((pattern) => pattern.id === id);
    if (found === undefined) throw new Error(`--patterns の ${id} はない。${ALL_PATTERNS.map((pattern) => pattern.id).join("、")} から選ぶ。`);
    return found;
  });
}

export function boundedInteger(name, value, fallback, max, min = 0) {
  const parsed = Number(value ?? fallback);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error(`--${name} は ${min}〜${max} の整数にする: ${value}`);
  return parsed;
}

async function prepareRun(options, resources) {
  const ownRun = options["run-id"] === undefined;
  const runId = options["run-id"] ?? `${newRunId()}-sse`;
  Object.assign(resources, { runId, ownRun });
  if (ownRun) {
    await launch({ "run-id": runId, synthetic: true, "dispatch-hold": true, ...(options["api-port"] ? { "api-port": options["api-port"] } : {}), ...(options["web-port"] ? { "web-port": options["web-port"] } : {}) });
  }
  const run = await readRun(runId);
  if (!run.synthetic || !run.dispatchHold) throw new Error("`launch --synthetic --dispatch-hold` の run だけで測る（実 Provider を呼ばず、実行を途中で止められる run）。");
  return run;
}

async function prepareAccount(run, context) {
  await executeLocalD1(run, [AUTH_RATE_LIMIT_RESET]);
  const user = await createAccount(run, { verified: true, garden: "検証SSE園", role: "owner" });
  const [[row]] = await executeLocalD1(run, [sql`SELECT id FROM user WHERE email = ${user.email};`]);
  await signIn(context, user);
  return { userId: row.id, organizationId: user.garden.organizationId };
}

function onStopSignals(handler) {
  const signals = ["SIGINT", "SIGTERM"];
  const listener = (signal) => {
    void handler().finally(() => { process.exit(signal === "SIGINT" ? 130 : 143); });
  };
  for (const signal of signals) process.once(signal, listener);
  return () => { for (const signal of signals) process.off(signal, listener); };
}

async function runPatterns({ run, context, proxy, account, patterns, trials, evidenceDirectory, releaseDelayMs }) {
  const results = [];
  for (const pattern of patterns) {
    for (let number = 1; number <= trials; number += 1) {
      const startedAt = Date.now();
      const result = await runTrial({ run, context, proxy, pattern, account, number, evidenceDirectory, releaseDelayMs })
        .catch((error) => erroredTrial(pattern, number, error, startedAt));
      results.push(result);
      console.log(trialLine(pattern, number, trials, result));
    }
  }
  return results;
}

async function writeEvidence(evidenceDirectory, { meta, summary, results }) {
  const report = renderReport({ meta, summary });
  await writeFile(path.join(evidenceDirectory, "results.json"), `${JSON.stringify({ meta, summary, trials: results }, null, 2)}\n`);
  await writeFile(path.join(evidenceDirectory, "report.md"), report);
  return report;
}

function createTeardown(resources) {
  let done = null;
  const releaseHold = () => setDispatchHold(resources.run, { action: "release" }).catch((error) => {
    console.error(`保留を外せなかった（${error.message}）。保留は ${DISPATCH_HOLD_MAX_MS / 1000} 秒で自然に外れる`);
  });
  const run = async () => {
    await Promise.allSettled([resources.run === null ? null : releaseHold(), resources.browser?.close(), resources.proxy?.close()]);
    if (resources.ownRun && resources.runId !== null) {
      await cleanup({ "run-id": resources.runId }).catch((error) => { console.error(`run ${resources.runId} を cleanup できなかった（${error.message}）。\`node scripts/verify-app.mjs cleanup --run-id ${resources.runId}\` で止める`); });
    }
  };
  return () => { done ??= run(); return done; };
}

export async function measure(options) {
  const patterns = selectedPatterns(options.patterns);
  const trials = boundedInteger("trials", options.trials, DEFAULT_TRIALS, 100, 1);
  const releaseDelayMs = boundedInteger("release-delay-ms", options["release-delay-ms"], RELEASE_DELAY_MS, 60_000);
  const resources = { runId: null, run: null, ownRun: false, proxy: null, browser: null };
  const teardown = createTeardown(resources);
  const stopListening = onStopSignals(teardown);
  try {
    resources.run = await prepareRun(options, resources);
    const { run } = resources;
    const evidenceDirectory = path.join(run.evidenceDirectory, `${newRunId()}-sse-recovery`);
    await mkdir(evidenceDirectory, { recursive: true });
    resources.proxy = await startFaultProxy();
    resources.browser = await loadPlaywright().chromium.launch({ proxy: { server: resources.proxy.origin } });
    const started = new Date();
    const context = await resources.browser.newContext({ baseURL: run.webOrigin, viewport: { width: 1280, height: 900 }, locale: "ja-JP", timezoneId: "Asia/Tokyo" });
    await context.addInitScript(seedSessionStorage, DEFAULT_INITIAL_SESSION_STORAGE);
    const account = await prepareAccount(run, context);
    const results = await runPatterns({ run, context, proxy: resources.proxy, account, patterns, trials, evidenceDirectory, releaseDelayMs });
    const summary = summarize(results);
    const meta = {
      startedAtJst: formatJst(started),
      finishedAtJst: formatJst(new Date()),
      head: run.git.head,
      dirty: run.git.dirty,
      target: `ローカルの合成モード（${run.webOrigin}、wrangler dev＋ローカル D1、合成 Provider）。開発環境の固定 URL ではない`,
      device: `${os.type()} ${os.release()}、Chromium ${resources.browser.version()}（Playwright、1280×900）`,
      trials,
      releaseDelayMs,
    };
    const report = await writeEvidence(evidenceDirectory, { meta, summary, results });
    console.log(`\n${report}`);
    console.log(`証跡：${path.relative(repositoryRoot, evidenceDirectory)}/`);
    if (!summary.passed) process.exitCode = 1;
    return { summary, evidenceDirectory };
  } finally {
    stopListening();
    await teardown();
  }
}

const HELP = `使い方: node scripts/sse-recovery.mjs [--run-id ID] [--trials ${DEFAULT_TRIALS}] [--patterns ${ALL_PATTERNS.map((pattern) => pattern.id).join(",")}] [--release-delay-ms ${RELEASE_DELAY_MS}]

T-STREAM-01 の Web で自動で回せる7パターンと対照を、それぞれ --trials 回くり返す。
${ALL_PATTERNS.map((pattern) => `  ${pattern.id}（${pattern.label}）：${pattern.description}`).join("\n")}
--run-id を省くと \`launch --synthetic --dispatch-hold\` で起動し、終わったら（Ctrl-C でも）cleanup する。--run-id はその形で起動した run だけを受ける（実 Provider を呼ばない）。
ブラウザは中継（proxy）を通して開き、中継が /api/v1/ai-runs/<id>/events の接続を TCP の接続ごと切る。実行は合成の Worker の dispatch を結果の保存の手前で止め（scripts/dispatch-hold.mjs）、実行中に画面を開く。--release-delay-ms は切断などのきっかけから結果の保存を進めるまでの時間で、実 Provider の待ち時間に近づけるときに延ばす。
${PASS_CRITERIA}なら終了コード 0、そうでなければ 1。証跡（results.json・report.md・復元できなかった画面）は run の evidence に残す。
${DEFINITIONS.invalid}
${DEFINITIONS.transport}`;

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
