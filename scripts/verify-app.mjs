import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isRecord } from "../packages/contracts/src/record.ts";
import { optionalInput, readInput, requireInput, unreadableInput } from "./cli-input.mjs";
import { loadDevelopmentConfig, repositoryRoot, validateDevelopmentConfig } from "./cloudflare-dev.mjs";
import { axeRequested, axeStepCell, axeTotalLine, createAxeChecker, renderAxeInventory, renderAxeSection } from "./drive-axe.mjs";
import { playScenario } from "./drive-checks.mjs";
import { createDriveCoverage } from "./drive-coverage.mjs";
import { parseViewport, resolveScreen } from "./drive-devices.mjs";
import { REJECTION_GRACE_MS, collectRejections, exitWithoutAbandonedScenarios, scenarioOutcome } from "./drive-rejections.mjs";
import { REMEASURE_RUNS, parseShard, partitionScenarios, updatedDurations } from "./drive-shards.mjs";
import { MATRIX_REPORT_FILE, RELEASE_MATRIX, RELEASE_MATRIX_SCENARIO, runReleaseMatrix } from "./release-matrix.mjs";
import { RETAKE_BUDGET_MS, RETAKE_LIMIT, TRACE_FILE, createRecorder, recordingRequested, retakeFailures } from "./drive-recording.mjs";
import { invitationExpiryStatement, sessionExpiryStatement, supportGrantExpiryStatement } from "./drive-time-shift.mjs";
import { markdownRow } from "./markdown-table.mjs";
import { isNonBlankText } from "./text-value.mjs";
import { AI_KEY_ENCRYPTION_KEY_VAR, LOCAL_DEV_VARS_FILE, VERIFY_APP_D1_TOKEN_VAR, executeLocalD1, localDevVars } from "./verify-app-d1.mjs";
import { DRIVE_IOS_MIN_APP_RELEASE } from "../.agents/skills/verify/scenarios/support/ios-release.mjs";

export { parseViewport, repositoryRoot };

export const runsDirectory = ".artifacts/verify-app";
export const scenariosDirectory = ".agents/skills/verify/scenarios";
export const DEFAULT_PORTS = Object.freeze({ api: 18787, web: 15173 });
export const DATABASE_NAME = "minori-v2-dev";
export const ROLES = Object.freeze(["owner", "admin", "member"]);

const READY_TIMEOUT_MS = 120_000;
const FAILURE_SCREENSHOT = "failure.png";
const OPTION_NAMES = new Set([
  "--ai-env", "--api-port", "--as", "--axe", "--base", "--device", "--dispatch-hold", "--email", "--evidence", "--garden", "--help", "--matrix", "--name", "--out", "--password", "--record", "--role",
  "--rows", "--run-id", "--shard", "--synthetic", "--verified", "--verify-exit", "--verify-log", "--viewport", "--web-port", "--without-external-ai",
]);

export function parseArgs(argv) {
  const positional = [];
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const [key, inline] = token.slice(2).split("=", 2);
    if (inline !== undefined) options[key] = inline;
    else if (argv[index + 1] !== undefined && !argv[index + 1].startsWith("--")) options[key] = argv[++index];
    else options[key] = true;
  }
  return { command: positional[0] ?? "help", positional: positional.slice(1), options };
}

export function assertKnownOptions(command, options) {
  if (command === "run") return;
  const unknown = Object.keys(options).map((key) => `--${key}`).filter((name) => !OPTION_NAMES.has(name));
  if (unknown.length > 0) throw new Error(`知らない引数: ${unknown.join("、")}。\`node scripts/verify-app.mjs help\` で使い方を見る（シナリオに渡す引数は run だけが受ける）`);
}

export function newRunId(now = new Date(), random = randomBytes(3).toString("hex")) {
  const stamp = now.toISOString().replace(/[-:]/gu, "").replace(/\.\d+Z$/u, "Z");
  return `${stamp}-${random}`;
}

export function runPaths(runId, root = repositoryRoot) {
  const runDirectory = path.join(root, runsDirectory, runId);
  return {
    runDirectory,
    runFile: path.join(runDirectory, "run.json"),
    stateDirectory: path.join(runDirectory, "state"),
    logsDirectory: path.join(runDirectory, "logs"),
    evidenceDirectory: path.join(runDirectory, "evidence"),
  };
}

export function localApiConfig(config, { webOrigin, assetsDirectory, entry, synthetic = false, aiVars = {}, root = repositoryRoot }) {
  validateDevelopmentConfig(config);
  if (typeof entry !== "string" || entry === "") throw new Error("ローカルの API には生成した入口（entry）が要る");
  const local = structuredClone(config);
  local.$schema = path.join(root, "apps/api/node_modules/wrangler/config-schema.json");
  local.account_id = "00000000000000000000000000000001";
  local.main = entry;
  local.assets.directory = assetsDirectory;
  local.observability.enabled = false;
  local.env.development.vars.AUTH_TRUSTED_ORIGIN = webOrigin;
  local.env.development.vars.AUTH_EMAIL_DELIVERY = synthetic ? "test-only" : "unavailable";
  local.env.development.secrets.required = [...local.env.development.secrets.required, VERIFY_APP_D1_TOKEN_VAR, ...(synthetic ? [AI_KEY_ENCRYPTION_KEY_VAR] : [])];
  local.env.development.vars.ORGANIZATION_APPLICATIONS = "open";
  local.env.development.vars.IOS_MIN_APP_RELEASE = DRIVE_IOS_MIN_APP_RELEASE;
  Object.assign(local.env.development.vars, aiVars);
  const database = local.env.development.d1_databases[0];
  database.database_id = "00000000-0000-4000-8000-000000000001";
  database.migrations_dir = path.join(root, "packages/db/drizzle");
  for (const bucket of local.env.development.r2_buckets) bucket.remote = false;
  database.remote = false;
  return local;
}

export const OUTBOX_KINDS = Object.freeze(["verification", "invitation"]);

function entryModule(root, relative) {
  return JSON.stringify(path.join(root, relative));
}

function plainEntrySource(root) {
  return `import worker from ${entryModule(root, "apps/api/src/index.ts")};
import { withVerifyAppD1 } from ${entryModule(root, "scripts/verify-app-d1.mjs")};

export * from ${entryModule(root, "apps/api/src/index.ts")};
export default withVerifyAppD1(worker);
`;
}

export function localEntrySource({ synthetic, dispatchHold = false, root = repositoryRoot }) {
  if (dispatchHold && !synthetic) throw new Error("--dispatch-hold は --synthetic と一緒に使う（実 Provider の実行は止めない）");
  return synthetic ? syntheticEntrySource(root, { dispatchHold }) : plainEntrySource(root);
}

function syntheticEntrySource(root, { dispatchHold }) {
  const module = (relative) => entryModule(root, relative);
  return `import { createWorker } from ${module("apps/api/src/index.ts")};
import { withVerifyAppD1 } from ${module("scripts/verify-app-d1.mjs")};
import { createLocalAiKeyServices } from ${module("scripts/verify-app-ai-keys.mjs")};
${dispatchHold ? `import { withDispatchHold } from ${module("scripts/dispatch-hold.mjs")};\n` : ""}import { invitationPath } from ${module("apps/api/src/domain/tenancy/invitation-link.ts")};

async function deliver(database, kind, recipient, url) {
  await database.prepare("CREATE TABLE IF NOT EXISTS verify_app_outbox (kind TEXT NOT NULL, recipient TEXT NOT NULL, url TEXT NOT NULL, created_at_ms INTEGER NOT NULL)").run();
  await database.prepare("INSERT INTO verify_app_outbox (kind, recipient, url, created_at_ms) VALUES (?, ?, ?, ?)").bind(kind, recipient, url, Date.now()).run();
}

function relativeUrl(value) {
  const url = new URL(value);
  return url.pathname + url.search;
}

const outbox = {
  auth: { sendVerificationEmail: (delivery, { database }) => deliver(database, "verification", delivery.to, relativeUrl(delivery.verificationUrl)) },
  invitations: { deliverInvitation: (delivery, { bindings }) => deliver(bindings.DB, "invitation", delivery.email, invitationPath(delivery)) },
};

const worker = createWorker({ outbox }, () => "outbox", createLocalAiKeyServices());

export * from ${module("apps/api/src/index.ts")};
export default withVerifyAppD1(${dispatchHold ? "withDispatchHold(worker)" : "worker"});
`;
}

export const SYNTHETIC_AI_MODULE = "apps/api/dist/transport/ai-runs/worker-runtime.js";
const SYNTHETIC_AI_REBUILD = "pnpm typegen && pnpm exec tsc -b";

function buildApiDist(root) {
  const tsc = createRequire(path.join(root, "package.json")).resolve("typescript/bin/tsc");
  const built = spawnSync(process.execPath, [tsc, "-b", path.join(root, "apps/api")], { cwd: root, encoding: "utf8" });
  if (built.status !== 0) throw new Error(`合成モードの AI 設定を作る apps/api のビルドが失敗した（exit ${built.status}）。\`${SYNTHETIC_AI_REBUILD}\` を実行する。\n${built.stdout}${built.stderr}`);
}

export async function syntheticAiVars(root = repositoryRoot, { build = buildApiDist } = {}) {
  build(root);
  const file = path.join(root, SYNTHETIC_AI_MODULE);
  if (optionalInput("合成モードの AI 設定", file, { kind: "file-stats" }) === null) throw new Error(`合成モードの AI 設定は ${SYNTHETIC_AI_MODULE} から作る。\`${SYNTHETIC_AI_REBUILD}\` を実行する。`);
  const { syntheticAiWorkerVars } = await import(pathToFileURL(file).href);
  if (typeof syntheticAiWorkerVars !== "function") throw new Error(`${SYNTHETIC_AI_MODULE} に syntheticAiWorkerVars がない（dist が古い）。\`${SYNTHETIC_AI_REBUILD}\` を実行する。`);
  return syntheticAiWorkerVars();
}

export const AI_ENV_NAMES = Object.freeze(["AI_PUBLISHED_FEATURES", "AI_FEATURE_CONFIG"]);

export function aiEnvVars(environment) {
  return Object.fromEntries(AI_ENV_NAMES.map((name) => {
    const value = environment[name];
    if (typeof value !== "string" || value === "") throw new Error(`--ai-env には環境変数 ${name} が要る`);
    return [name, value];
  }));
}

export function outboxQuery(kind, recipient) {
  if (!OUTBOX_KINDS.includes(kind)) throw new Error(`受信箱の種類は ${OUTBOX_KINDS.join(" / ")} のいずれか: ${kind}`);
  return `SELECT url FROM verify_app_outbox WHERE kind = ${sqlString(kind)} AND recipient = ${sqlString(recipient)} ORDER BY created_at_ms DESC, rowid DESC LIMIT 1;`;
}

export function accountQuery(email) {
  return `SELECT COUNT(*) AS accounts FROM user WHERE email = ${sqlString(email)};`;
}

export const AUTH_RATE_LIMIT_RESET = "DELETE FROM auth_rate_limit_counters;";
export const AI_KEY_ATTEMPT_LIMIT_RESET = "DELETE FROM ai_key_attempt_limits;";
export const CLIENT_ERROR_REPORT_LIMIT_RESET = "DELETE FROM client_error_report_limits;";

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function membershipStatements({ email, role, organizationId, memberId, now }) {
  if (!ROLES.includes(role)) throw new Error(`--role は ${ROLES.join(" / ")} のいずれか: ${role}`);
  return [
    `INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT ${sqlString(memberId)}, ${sqlString(organizationId)}, id, ${sqlString(role)}, ${now} FROM user WHERE email = ${sqlString(email)};`,
    `INSERT INTO membership_states (member_id, organization_id, user_id, status, created_at_ms, updated_at_ms) SELECT ${sqlString(memberId)}, ${sqlString(organizationId)}, id, 'active', ${now}, ${now} FROM user WHERE email = ${sqlString(email)};`,
  ];
}

export function seedStatements({ email, verified, garden, role, organizationId, memberId, slug, now }) {
  const statements = [];
  if (verified) statements.push(`UPDATE user SET email_verified = 1 WHERE email = ${sqlString(email)};`);
  if (garden) {
    if (!ROLES.includes(role)) throw new Error(`--role は ${ROLES.join(" / ")} のいずれか: ${role}`);
    statements.push(
      `INSERT INTO organization (id, name, slug, created_at) VALUES (${sqlString(organizationId)}, ${sqlString(garden)}, ${sqlString(slug)}, ${now});`,
      `INSERT INTO organization_states (organization_id, status, created_at_ms, updated_at_ms) VALUES (${sqlString(organizationId)}, 'active', ${now}, ${now});`,
      ...membershipStatements({ email, role, organizationId, memberId, now }),
    );
  }
  return statements;
}

function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1" }, () => server.close(() => resolve(true)));
  });
}

function gitState() {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" }).stdout.trim();
  const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: repositoryRoot, encoding: "utf8" }).stdout.trim();
  return { head, dirty: status.length > 0 };
}

function parseRun(value) {
  if (!isRecord(value) || typeof value.runId !== "string" || !isRecord(value.git) || typeof value.git.head !== "string") throw new Error("run の記録の形ではない（runId・git.head がない）");
  return value;
}

const isAxeStep = (axe) => axe === undefined || (isRecord(axe) && isRecord(axe.counts) && Array.isArray(axe.rules));
const isStep = (step) => isRecord(step) && typeof step.name === "string" && typeof step.screenshot === "string" && isAxeStep(step.axe);
const isAxeRun = (axe) => axe === undefined || axe === null || (isRecord(axe) && typeof axe.version === "string");

function parseResult(value) {
  if (!isRecord(value) || typeof value.scenario !== "string" || typeof value.status !== "string" || !Array.isArray(value.steps) || !Number.isInteger(value.durationMs)) throw new Error("シナリオの結果の形ではない（scenario・status・steps・durationMs がない）");
  if (!value.steps.every(isStep) || !isAxeRun(value.axe)) throw new Error("シナリオの結果の形ではない（steps の name・screenshot か、axe の version・counts・rules の形が違う）");
  return value;
}

const RUN_RECORD = Object.freeze({ kind: "json", parse: parseRun });
const SCENARIO_RESULT = Object.freeze({ kind: "json", parse: parseResult });

export function readScenarioResult(label, directory) {
  return optionalInput(label, path.join(directory, "result.json"), SCENARIO_RESULT);
}

export function readRun(runId) {
  const id = runId ?? latestRunId();
  if (!id) throw new Error("記録された run がない。先に `node scripts/verify-app.mjs launch` を実行する。");
  return requireInput(runId === undefined ? "最新の run" : `--run-id ${id}`, runPaths(id).runFile, RUN_RECORD);
}

async function writeRun(run) {
  await writeFile(runPaths(run.runId).runFile, `${JSON.stringify(run, null, 2)}\n`);
}

function latestRunId() {
  return runNames().at(-1) ?? null;
}

function runNames() {
  const runs = optionalInput("run の置き場", path.join(repositoryRoot, runsDirectory), { kind: "directory" });
  return (runs ?? []).map((entry) => entry.name).filter((name) => !name.startsWith(".")).toSorted();
}

function spawnLogged(command, args, { logFile, env, detached, cwd = repositoryRoot }) {
  const out = openSync(logFile, "a");
  const child = spawn(command, args, {
    cwd,
    detached,
    stdio: ["ignore", out, out],
    env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false", ...env },
  });
  closeSync(out);
  return child;
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function waitForUrl(url, { timeoutMs = READY_TIMEOUT_MS, alive = () => true } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";
  while (Date.now() < deadline) {
    if (!alive()) throw new Error(`${url} の起動前にプロセスが終了した`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      if (response.ok) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await new Promise((resolve) => { setTimeout(resolve, 500); });
  }
  throw new Error(`${url} が ${timeoutMs}ms 以内に応答しない（${lastError}）`);
}

const API_DIRECTORY = path.join(repositoryRoot, "apps/api");
const wranglerPackage = createRequire(path.join(API_DIRECTORY, "package.json")).resolve("wrangler/package.json");
const WRANGLER_ENTRY = path.join(path.dirname(wranglerPackage), JSON.parse(readFileSync(wranglerPackage, "utf8")).bin.wrangler);

export function wranglerCommand(args) {
  return { command: process.execPath, args: [WRANGLER_ENTRY, ...args], cwd: API_DIRECTORY };
}

function localOptions(run) {
  return ["--config", run.apiConfig, "--env", "development", "--local", "--persist-to", run.stateDirectory];
}

async function latestOutboxUrl(run, kind, recipient) {
  if (!run.synthetic) throw new Error("受信箱は `launch --synthetic` で起動した run だけにある");
  const [[row]] = await executeLocalD1(run, [outboxQuery(kind, recipient)]);
  if (!row) throw new Error(`${recipient} 宛ての ${kind} が受信箱にない`);
  return row.url;
}

async function startProcesses(run, paths) {
  const migration = wranglerCommand(["d1", "migrations", "apply", DATABASE_NAME, ...localOptions(run)]);
  const migrate = spawnLogged(migration.command, migration.args, {
    cwd: migration.cwd, logFile: path.join(paths.logsDirectory, "migrate.log"), detached: false,
  });
  const migrated = await waitForExit(migrate);
  if (migrated !== 0) throw new Error(`ローカルD1のmigrationが失敗した（exit ${migrated}）。${paths.logsDirectory}/migrate.log を見る。`);

  const server = wranglerCommand(["dev", ...localOptions(run), "--ip", "127.0.0.1", "--port", String(run.ports.api), "--log-level", "warn"]);
  const api = spawnLogged(server.command, server.args, {
    cwd: server.cwd, logFile: path.join(paths.logsDirectory, "api.log"), detached: true,
  });
  run.processes.api = api.pid;
  const web = spawnLogged("pnpm", ["--filter", "@minori/client", "exec", "react-router", "dev", "--host", "127.0.0.1", "--port", String(run.ports.web), "--strictPort"], {
    logFile: path.join(paths.logsDirectory, "web.log"), detached: true, env: { MINORI_API_ORIGIN: run.apiOrigin },
  });
  run.processes.web = web.pid;
  api.unref();
  web.unref();
  await writeRun(run);
  await waitForUrl(`${run.apiOrigin}/api/health`, { alive: () => isAlive(api.pid) });
  await waitForUrl(`${run.webOrigin}/`, { alive: () => isAlive(web.pid) });
}

export async function launch(options) {
  const runId = options["run-id"] ?? newRunId();
  const ports = { api: Number(options["api-port"] ?? DEFAULT_PORTS.api), web: Number(options["web-port"] ?? DEFAULT_PORTS.web) };
  for (const [name, port] of Object.entries(ports)) {
    if (!await portIsFree(port)) {
      throw new Error(`${name} のポート ${port} は使用中。ほかのインスタンスを操作しないため停止する。別ポートは --${name}-port で指定する。`);
    }
  }
  const paths = runPaths(runId);
  if (optionalInput(`--run-id ${runId}`, paths.runFile, { kind: "link-stats" }) !== null) throw new Error(`run ${runId} は既にある`);
  await Promise.all([paths.stateDirectory, paths.logsDirectory, paths.evidenceDirectory].map((directory) => mkdir(directory, { recursive: true })));

  const webOrigin = `http://localhost:${ports.web}`;
  const apiOrigin = `http://127.0.0.1:${ports.api}`;
  const apiConfig = path.join(paths.stateDirectory, "wrangler.dev.jsonc");
  const synthetic = options.synthetic === true;
  const dispatchHold = options["dispatch-hold"] === true;
  const aiEnv = options["ai-env"] === true;
  if (synthetic && aiEnv) throw new Error("--synthetic と --ai-env は同時に使えない（合成モードは合成 Provider の AI 設定を env に入れる）");
  const run = {
    runId,
    synthetic,
    dispatchHold,
    aiEnv,
    aiAvailable: synthetic || aiEnv,
    startedAt: new Date().toISOString(),
    git: gitState(),
    ports,
    webOrigin,
    apiOrigin,
    apiConfig,
    stateDirectory: paths.stateDirectory,
    logsDirectory: paths.logsDirectory,
    evidenceDirectory: paths.evidenceDirectory,
    processes: {},
    seeded: [],
    cleanedAt: null,
  };
  await writeRun(run);

  try {
    const assetsDirectory = path.join(paths.stateDirectory, "unused-assets");
    await mkdir(assetsDirectory);
    const entry = path.join(paths.stateDirectory, "local-entry.mjs");
    await writeFile(entry, localEntrySource({ synthetic, dispatchHold }));
    await writeFile(apiConfig, `${JSON.stringify(localApiConfig(await loadDevelopmentConfig(), { webOrigin, assetsDirectory, entry, synthetic, aiVars: synthetic ? await syntheticAiVars() : aiEnv ? aiEnvVars(process.env) : {} }), null, 2)}\n`);
    await writeFile(path.join(paths.stateDirectory, LOCAL_DEV_VARS_FILE), localDevVars({ authSecret: randomBytes(32).toString("hex"), d1Token: randomBytes(32).toString("hex"), aiKeyEncryptionKey: synthetic ? randomBytes(32).toString("base64") : null }), { mode: 0o600 });
    await startProcesses(run, paths);
  } catch (error) {
    await cleanup({ "run-id": runId });
    throw error;
  }
  run.readyAt = new Date().toISOString();
  await writeRun(run);
  console.log(JSON.stringify({ runId, synthetic, aiEnv, webOrigin, apiOrigin, evidenceDirectory: paths.evidenceDirectory }, null, 2));
}

async function check(name, action) {
  try {
    const detail = await action();
    return { name, ok: true, detail };
  } catch (error) {
    return { name, ok: false, detail: error.message };
  }
}

export async function doctorChecks(run, current = gitState()) {
  return Promise.all([
    check("run は後片付け前", async () => {
      if (run.cleanedAt) throw new Error(`cleanup 済み（${run.cleanedAt}）`);
      return run.runId;
    }),
    check("API プロセスが生きている", async () => {
      if (!isAlive(run.processes.api)) throw new Error(`pid ${run.processes.api} がない`);
      return `pid ${run.processes.api}`;
    }),
    check("Web プロセスが生きている", async () => {
      if (!isAlive(run.processes.web)) throw new Error(`pid ${run.processes.web} がない`);
      return `pid ${run.processes.web}`;
    }),
    check("API /api/health", async () => {
      const response = await fetch(`${run.apiOrigin}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return JSON.stringify(await response.json());
    }),
    check("Web から API への proxy", async () => {
      const response = await fetch(`${run.webOrigin}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return `HTTP ${response.status}`;
    }),
    check("Web の画面", async () => {
      const response = await fetch(`${run.webOrigin}/`, { signal: AbortSignal.timeout(10_000) });
      const body = await response.text();
      if (!response.ok || !body.includes("<html lang=\"ja\"")) throw new Error(`HTTP ${response.status}、minori の HTML ではない`);
      return `HTTP ${response.status}`;
    }),
    check("起動時と同じコミット", async () => {
      if (current.head !== run.git.head) throw new Error(`起動時 ${run.git.head} / 現在 ${current.head}。launch し直す。`);
      return `${current.head}${current.dirty ? "（未コミットの変更あり）" : ""}`;
    }),
  ]);
}

async function doctor(options) {
  const run = readRun(options["run-id"]);
  const results = await doctorChecks(run);
  for (const result of results) console.log(`${result.ok ? "OK " : "NG "} ${result.name}: ${result.detail}`);
  if (results.some((result) => !result.ok)) process.exitCode = 1;
}

async function addGarden(run, email, { garden, role = "owner" }) {
  const organizationId = randomUUID();
  await executeLocalD1(run, seedStatements({
    email, verified: false, garden, role, organizationId, memberId: randomUUID(), slug: `verify-${organizationId.slice(0, 8)}`, now: Date.now(),
  }));
  return { organizationId, name: garden, role };
}

async function addMembership(run, email, { organizationId, name, role = "member" }) {
  await executeLocalD1(run, membershipStatements({ email, role, organizationId, memberId: randomUUID(), now: Date.now() }));
  return { organizationId, name, role };
}

async function loadContracts() {
  return import(pathToFileURL(path.join(repositoryRoot, "packages/contracts/dist/index.js")).href);
}

async function currentConsentVersions() {
  return (await loadContracts()).CURRENT_CONSENT_VERSIONS;
}

async function grantExternalAi(run, email) {
  const { EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION } = await loadContracts();
  await executeLocalD1(run, [`INSERT OR IGNORE INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) SELECT ${sqlString(randomUUID())}, id, 'external_ai', ${sqlString(EXTERNAL_AI_CONSENT_SCOPE)}, ${sqlString(EXTERNAL_AI_CONSENT_VERSION)}, ${Date.now()} FROM user WHERE email = ${sqlString(email)};`]);
}

async function countAccounts(run, statements) {
  const accounts = (await executeLocalD1(run, statements)).at(-1)[0]?.accounts;
  if (!Number.isInteger(accounts)) throw new Error(`ローカルD1から利用者の件数を読めない: ${JSON.stringify(accounts)}`);
  return accounts;
}

export function normalizeEmail(email) {
  if (!isNonBlankText(email)) throw new Error("--email にはメールアドレスを書く");
  return email.trim().toLowerCase();
}

export async function createAccount(run, options) {
  const email = normalizeEmail(options.email ?? `verify-${randomUUID()}@example.invalid`);
  if (options.email !== undefined && await countAccounts(run, [accountQuery(email)]) !== 0) {
    throw new Error(`${email} は既に登録されている。seed は新しい利用者だけを作る。`);
  }
  const password = options.password ?? `verify-only-${randomBytes(6).toString("hex")}`;
  const name = options.name ?? "検証ユーザー";
  const response = await fetch(`${run.apiOrigin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: run.webOrigin, connection: "close" },
    body: JSON.stringify({ name, email, password, consents: await currentConsentVersions() }),
  });
  if (response.status !== 202 && response.status !== 200) {
    throw new Error(`登録APIが ${response.status} を返した: ${await response.text()}`);
  }
  const verified = options.verified === true;
  if (await countAccounts(run, [...seedStatements({ email, verified, garden: null }), accountQuery(email)]) !== 1) {
    throw new Error(`登録APIが ${response.status} を返したが ${email} が作られていない。登録APIは回数制限の超過や入力の拒否でも 202 を返す。API のログを見る。`);
  }
  const garden = typeof options.garden === "string" ? await addGarden(run, email, { garden: options.garden, role: options.role ?? "owner" }) : null;
  if (options.externalAi !== false) await grantExternalAi(run, email);
  return { email, password, name, verified, garden };
}

export async function seedUser(options) {
  const run = readRun(options["run-id"]);
  const record = await createAccount(run, { ...options, externalAi: options["without-external-ai"] !== true });
  run.seeded.push(record);
  await writeRun(run);
  console.log(JSON.stringify(record, null, 2));
}

export function loadPlaywright(requireFrom = createRequire(import.meta.url)) {
  const specifier = process.env.MINORI_PLAYWRIGHT_MODULE ?? "playwright";
  try {
    return requireFrom(specifier);
  } catch (error) {
    throw new Error(`Playwright（${specifier}）を読み込めない。クラウド環境は導入済み。ローカルでは \`npm i -g playwright && npx playwright install chromium\` 後に NODE_PATH を通すか、MINORI_PLAYWRIGHT_MODULE で場所を指定する。（${error.message}）`);
  }
}

function resolveScenario(name) {
  if (name.endsWith(".mjs")) {
    requireInput("シナリオ", path.resolve(name), { kind: "file-stats" });
    return path.resolve(name);
  }
  const file = path.join(repositoryRoot, scenariosDirectory, `${name}.mjs`);
  if (optionalInput("シナリオ", file, { kind: "file-stats" }) === null) throw new Error(`シナリオ ${name} がない。${scenariosDirectory}/ を見る。`);
  return file;
}

export function evidenceUrl(href) {
  const url = new URL(href);
  if (url.searchParams.has("token")) url.searchParams.set("token", "redacted");
  return url.pathname + url.search;
}

function renderStepTable(result) {
  const headings = ["#", "操作", "画面", "URL", "スクリーンショット", ...(result.axe ? ["a11y 違反"] : [])];
  return [
    markdownRow(headings),
    markdownRow(headings.map(() => "---")),
    ...result.steps.map((step, index) => markdownRow([index + 1, step.name, step.screen ?? "—", `\`${step.url}\``, `[${step.screenshot}](${step.screenshot})`, ...(result.axe ? [axeStepCell(step)] : [])])),
  ];
}

export function renderSummary(result) {
  const lines = [
    `# 検証結果: ${result.scenario}`,
    "",
    `- 結果: ${result.status === "passed" ? "成功" : "失敗"}`,
    `- run: \`${result.runId}\` / コミット \`${result.git.head}\`${result.git.dirty ? "（未コミットの変更あり）" : ""}`,
    `- 画面サイズ: ${result.viewport.width}x${result.viewport.height}${result.device ? `（端末 ${result.device}）` : ""}${result.matrix ? `（リリースマトリクスの行 ${result.matrix}）` : ""}`,
    `- ブラウザ: ${result.browser.name} ${result.browser.version}`,
    `- 開始: ${result.startedAt} / 終了: ${result.finishedAt}`,
    `- コンソールエラー: ${result.consoleErrors.length} 件 / 5xx 応答: ${result.serverErrors.length} 件`,
    ...(result.axe ? [`- ${axeTotalLine(result)}`] : []),
    ...(result.retakeOf ? [`- 撮り直し: 判定に使わない。判定した実行は \`../${result.retakeOf}/summary.md\``] : []),
    ...(result.recording ? [
      `- trace: [${result.recording.trace}](${result.recording.trace})（https://trace.playwright.dev に落とすか、\`npx playwright show-trace ${result.recording.trace}\` で開く）`,
      `- 動画: ${result.recording.videos.map((video) => `[${video}](${video})`).join("、")}`,
    ] : []),
    "",
    "## 操作と結果",
    "",
    ...renderStepTable(result),
    ...renderAxeSection(result),
  ];
  if (result.consoleErrors.length > 0 || result.serverErrors.length > 0) {
    lines.push("", "## コンソールエラーと5xx応答", "", ...[...result.consoleErrors, ...result.serverErrors].map((entry) => `- \`${entry}\``));
  }
  for (const note of result.notes) lines.push("", `## ${note.heading}`, "", ...note.lines);
  if (result.error) lines.push("", "## 失敗", "", "```text", result.error, "```");
  return `${lines.join("\n")}\n`;
}

export const DEFAULT_INITIAL_SESSION_STORAGE = Object.freeze({ "minori:launch-intro-session": "1" });

export function seedSessionStorage(entries) {
  try {
    for (const [key, value] of Object.entries(entries)) window.sessionStorage.setItem(key, value);
  } catch {
    return;
  }
}

function randomSourceAddress() {
  return ["10", ...Array.from({ length: 3 }, () => String(randomInt(256)))].join(".");
}

export async function submitLogin(page, account) {
  await page.context().setExtraHTTPHeaders({ "cf-connecting-ip": randomSourceAddress() });
  await page.goto("/login");
  await page.getByLabel("メールアドレス", { exact: true }).fill(account.email);
  await page.getByLabel("パスワード", { exact: true }).fill(account.password);
  const response = page.waitForResponse((candidate) => candidate.url().endsWith("/api/auth/sign-in/email"));
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  return (await response).status();
}

export async function waitForSignedInHome(page) {
  await page.waitForURL((url) => url.pathname === "/");
  await page.locator("#home-title").waitFor();
}

async function apiSessionLimits() {
  return import(pathToFileURL(path.join(repositoryRoot, "apps/api/dist/auth.js")).href);
}

async function monthlyAiCostStatements(garden, yen) {
  const { currentJstMonthlyPeriod } = await import(pathToFileURL(path.join(repositoryRoot, "apps/api/dist/domain/usage/index.js")).href);
  const id = sqlString(`drive-monthly-ai-cost:${garden.organizationId}`);
  const now = sqlString(new Date().toISOString());
  return [
    `DELETE FROM quota_balances WHERE id = ${id};`,
    `INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES (${id}, ${sqlString(garden.organizationId)}, NULL, 'null', 'seisaku', ${sqlString(currentJstMonthlyPeriod(Date.now()).key)}, 'provider_cost_jpy_micros', 1000000000000, 0, ${yen * 1_000_000}, ${now}, ${now});`,
  ];
}

export function scenarioD1Helpers(run) {
  return {
    joinGarden: (member, gardenOptions) => addGarden(run, member.email, gardenOptions),
    addMember: (member, garden, role) => addMembership(run, member.email, { organizationId: garden.organizationId, name: garden.name, role }),
    expireTermsConsent: (user) => executeLocalD1(run, [`UPDATE consent_records SET withdrawn_at_ms = ${Date.now()} WHERE purpose = 'terms_privacy' AND withdrawn_at_ms IS NULL AND user_id = (SELECT id FROM user WHERE email = ${sqlString(user.email)});`]),
    grantOperator: (user) => executeLocalD1(run, [`INSERT INTO platform_operators (user_id, created_at_ms) SELECT id, ${Date.now()} FROM user WHERE email = ${sqlString(user.email)};`]),
    expireSessions: async (user) => {
      const { SESSION_ABSOLUTE_SECONDS, SESSION_IDLE_SECONDS } = await apiSessionLimits();
      return executeLocalD1(run, [sessionExpiryStatement({ email: normalizeEmail(user.email), absoluteSeconds: SESSION_ABSOLUTE_SECONDS, idleSeconds: SESSION_IDLE_SECONDS })]);
    },
    expireInvitations: (recipient, garden) => executeLocalD1(run, [invitationExpiryStatement({ email: normalizeEmail(recipient.email), organizationId: garden.organizationId })]),
    expireSupportGrants: (operator) => executeLocalD1(run, [supportGrantExpiryStatement({ operatorEmail: normalizeEmail(operator.email) })]),
    failAiKey: (garden, provider, { kind, status }) => executeLocalD1(run, [`UPDATE organization_ai_credentials SET status = ${sqlString(status)}, state_version = state_version + 1, last_failure_kind = ${sqlString(kind)}, last_failure_at_ms = ${Date.now()} WHERE organization_id = ${sqlString(garden.organizationId)} AND provider = ${sqlString(provider)};`]),
    setMonthlyAiCost: async (garden, yen) => executeLocalD1(run, await monthlyAiCostStatements(garden, yen)),
    feedbackRows: async (user) => (await executeLocalD1(run, [`SELECT f.run_id, f.rating, f.consent_id IS NOT NULL AS has_consent, f.snapshot_content IS NOT NULL AS has_snapshot FROM feedback_submissions f JOIN user u ON u.id = f.user_id WHERE u.email = ${sqlString(user.email)} ORDER BY f.run_id;`]))[0],
  };
}

export const SCENARIO_D1_HELPER_NAMES = Object.freeze(Object.keys(scenarioD1Helpers(null)));

async function openPage(browser, { contextOptions, recorder, coverage, initialSessionStorage }) {
  const context = await browser.newContext(contextOptions);
  await recorder.start(context);
  await context.addInitScript(seedSessionStorage, initialSessionStorage);
  const page = await context.newPage();
  await coverage.start(page);
  return { context, page };
}

export function runScenario(name, options) {
  return collectRejections(options.retakeOf ? `${name}（撮り直し）` : name, options.rejectionGraceMs ?? REJECTION_GRACE_MS, (rejections) => recordScenario(name, options, rejections));
}

async function recordScenario(name, options, rejections) {
  const began = Date.now();
  const scenarioFile = resolveScenario(name);
  const run = readRun(options["run-id"]);
  if (run.cleanedAt) throw new Error(`run ${run.runId} は cleanup 済み`);
  const scenario = await import(pathToFileURL(scenarioFile).href);
  const screen = resolveScreen(options, () => loadPlaywright().devices);
  const { viewport } = screen.contextOptions;
  const playwright = loadPlaywright();
  const record = recordingRequested(options.record);
  const scenarioName = path.basename(scenarioFile, ".mjs");
  const directory = path.join(run.evidenceDirectory, `${newRunId()}-${scenarioName}`);
  await mkdir(directory, { recursive: true });

  const coverage = createDriveCoverage({ directory: screen.browserName === "chromium" ? process.env.NODE_V8_COVERAGE : undefined, name: path.basename(directory), webOrigin: run.webOrigin, root: repositoryRoot });
  const recorder = createRecorder({ record, directory, viewport });
  const axeChecker = createAxeChecker({ enabled: axeRequested(options.axe), directory });
  const browser = await playwright[screen.browserName].launch(coverage.launchOptions);
  const opened = await openPage(browser, {
    contextOptions: { baseURL: run.webOrigin, locale: "ja-JP", timezoneId: "Asia/Tokyo", ...screen.contextOptions, ...recorder.contextOptions },
    recorder,
    coverage,
    initialSessionStorage: scenario.initialSessionStorage ?? DEFAULT_INITIAL_SESSION_STORAGE,
  }).catch(async (error) => {
    await browser.close();
    throw error;
  });
  const { context, page } = opened;
  const result = {
    scenario: scenarioName,
    runId: run.runId,
    git: gitState(),
    viewport,
    device: screen.device,
    matrix: screen.matrix,
    browser: { name: screen.browserName, version: browser.version() },
    startedAt: new Date().toISOString(),
    steps: [],
    retakeOf: options.retakeOf ?? null,
    recording: null,
    axe: axeChecker.enabled ? { version: axeChecker.version } : null,
    consoleErrors: [],
    serverErrors: [],
    notes: [],
    status: "passed",
    error: null,
    failureScreenshot: null,
    durationMs: null,
  };
  page.on("console", (message) => { if (message.type() === "error") result.consoleErrors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 500) result.serverErrors.push(`${response.status()} ${response.url()}`); });

  const capture = async (stepName, { screen = null, fullPage = true } = {}, checks) => {
    const index = String(result.steps.length + 1).padStart(2, "0");
    const screenshot = `${index}.png`;
    await page.screenshot({ path: path.join(directory, screenshot), fullPage });
    const aria = await page.locator("body").ariaSnapshot();
    await writeFile(path.join(directory, `${index}.aria.yml`), `${aria}\n`);
    const axe = await axeChecker.check(page, index);
    result.steps.push({ name: stepName, screen, checks, url: evidenceUrl(page.url()), screenshot, aria: `${index}.aria.yml`, ...(axe ? { axe } : {}) });
  };
  const login = (account) => submitLogin(page, account);
  const signedInHome = () => waitForSignedInHome(page);
  const logout = async () => {
    await page.goto("/login");
    await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
    await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  };
  const registerVerified = async ({ name, email, password, externalAi = true }) => {
    await page.goto("/register");
    await page.getByLabel("お名前", { exact: true }).fill(name);
    await page.getByLabel("メールアドレス", { exact: true }).fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill(password);
    await page.getByRole("checkbox", { name: "利用規約とプライバシーポリシーに同意します" }).check();
    await page.getByRole("button", { name: "アカウントを作成", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "登録を受け付けました" }).waitFor();
    await page.goto(await latestOutboxUrl(run, "verification", email));
    await page.getByRole("button", { name: "メールアドレスを確認する", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "確認が完了しました" }).waitFor();
    const status = await login({ email, password });
    if (status !== 200) throw new Error(`登録した利用者のログインが ${status} を返した`);
    await signedInHome();
    if (externalAi) await grantExternalAi(run, email);
  };
  const note = (heading, lines) => { result.notes.push({ heading, lines: [...lines] }); };
  const account = (selector) => {
    const found = run.seeded.filter((record) => selector === undefined || selector === true || record.email === normalizeEmail(selector));
    if (found.length === 0) throw new Error("seed-user で作った利用者がいない");
    return found.at(-1);
  };

  let failure = null;
  try {
    await executeLocalD1(run, [AUTH_RATE_LIMIT_RESET, AI_KEY_ATTEMPT_LIMIT_RESET, CLIENT_ERROR_REPORT_LIMIT_RESET]);
    const dataHelpers = rejections.untilFinished({
      outbox: (kind, recipient) => latestOutboxUrl(run, kind, recipient),
      seed: (seedOptions) => createAccount(run, seedOptions),
      ...scenarioD1Helpers(run),
    });
    await playScenario(page, {
      capture,
      run: (checks) => rejections.whilePlaying(scenario.default({ page, context, run, login, signedInHome, logout, registerVerified, account, ...dataHelpers, note, options, ...checks })),
    });
    await coverage.finish();
  } catch (error) {
    failure = { error };
  } finally {
    result.finishedAt = new Date().toISOString();
    if (failure !== null || rejections.reasons().length > 0) {
      result.failureScreenshot = await page.screenshot({ path: path.join(directory, FAILURE_SCREENSHOT), fullPage: true }).then(() => FAILURE_SCREENSHOT, () => null);
    }
    try {
      for (const target of [page, context]) await target.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
      result.recording = await recorder.finish(context);
    } finally {
      await browser.close();
      await rejections.finish();
      Object.assign(result, scenarioOutcome(failure, rejections.reasons()));
      result.durationMs = Date.now() - began;
      await writeFile(path.join(directory, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
      await writeFile(path.join(directory, "summary.md"), renderSummary(result));
    }
  }
  console.log(`${result.retakeOf ? "撮り直し " : ""}${result.status === "passed" ? "成功" : "失敗"}: ${path.relative(repositoryRoot, directory)}/summary.md`);
  if (result.status !== "passed") console.error(result.error);
  if (result.status !== "passed" && !result.retakeOf) process.exitCode = 1;
  return { status: result.status, directory, durationMs: result.durationMs, viewport, browser: result.browser };
}

export async function listScenarioNames(root = repositoryRoot) {
  return (await readdir(path.join(root, scenariosDirectory))).filter((file) => file.endsWith(".mjs")).map((file) => file.slice(0, -".mjs".length)).sort();
}

export const SUITE_OWNER = Object.freeze({ verified: true, garden: "検証ひまわり園", role: "owner" });

async function withSyntheticRun(options, body) {
  const runId = options["run-id"] ?? newRunId();
  await launch({ ...options, "run-id": runId, synthetic: true });
  try {
    return await body(runId);
  } finally {
    await cleanup({ "run-id": runId });
  }
}

export async function runScenarios(names, { startedAt, ...options }) {
  const results = [];
  for (const name of names) results.push({ name, ...await runScenario(name, options) });
  const failed = results.filter((result) => result.status !== "passed");
  console.log(`シナリオ ${results.length} 本: 成功 ${results.length - failed.length} / 失敗 ${failed.length}${failed.length > 0 ? `（${failed.map((result) => result.name).join("、")}）` : ""}`);
  if (failed.length > 0 || results.length !== names.length) process.exitCode = 1;
  await retakeFailures(results, {
    startedAt,
    retake: async ({ name, directory }) => (await runScenario(name, { ...options, axe: undefined, record: true, retakeOf: path.basename(directory) })).status,
  });
}

async function suite(options) {
  const shard = parseShard(options.shard);
  axeRequested(options.axe);
  const all = await listScenarioNames();
  if (all.length === 0) throw new Error(`${scenariosDirectory}/ にシナリオがない`);
  const names = shard === null ? all : partitionScenarios(all, shard.total)[shard.index - 1].names;
  if (names.length === 0) throw new Error(`shard ${options.shard} に割り当てたシナリオがない（全 ${all.length} 本）`);
  if (shard !== null) console.log(`shard ${shard.index}/${shard.total}: 全 ${all.length} 本のうち ${names.length} 本`);
  const startedAt = Date.now();
  await withSyntheticRun(options, async (runId) => {
    await seedUser({ "run-id": runId, ...SUITE_OWNER });
    await runScenarios(names, { "run-id": runId, axe: options.axe, startedAt });
  });
}

function matrix(options) {
  return runReleaseMatrix(options, { loadPlaywright, withSyntheticRun, runScenario, runPaths, gitState, writeFile });
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "gu");
const TOKEN_PATTERN = /([?&#]token=)[^&#\s)`]+/gu;
const NODE_TEST_COUNTERS = Object.freeze(["tests", "pass", "fail", "cancelled", "skipped", "todo"]);

export function redactTokens(text) {
  return String(text).replace(TOKEN_PATTERN, "$1redacted");
}

export function verifySteps(scripts) {
  const verify = scripts.verify ?? "";
  return verify.split("&&").map((part) => part.trim()).filter((part) => part.startsWith("pnpm ")).map((part) => part.slice("pnpm ".length).trim());
}

function stepStatus(name, { started, failedStep, exitCode }) {
  if (!started.includes(name)) return "未実行";
  if (name === failedStep) return "失敗";
  return exitCode === null ? "実行（結果未確認）" : "成功";
}

export function summarizeVerifyLog(text, { scripts, exitCode = null }) {
  const commandToScript = new Map(Object.entries(scripts).map(([name, command]) => [command, name]));
  const steps = verifySteps(scripts);
  const started = [];
  const testRuns = [];
  const failedTests = [];
  const pnpmErrors = [];
  let currentScript = null;
  let currentRun = null;
  for (const rawLine of text.replace(ANSI_PATTERN, "").split(/\r?\n/u)) {
    const line = rawLine.trimEnd();
    const echoed = /^[$>] (.+)$/u.exec(line.trim());
    const script = echoed ? commandToScript.get(echoed[1]) : undefined;
    if (script) {
      if (/^test(:|$)/u.test(script)) currentScript = script;
      if (steps.includes(script) && !started.includes(script)) started.push(script);
      continue;
    }
    const counter = /^(?:ℹ|#) (\w+) (\d+)$/u.exec(line.trim());
    if (counter && NODE_TEST_COUNTERS.includes(counter[1])) {
      if (counter[1] === "tests") {
        currentRun = { script: currentScript, tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
        testRuns.push(currentRun);
      }
      if (currentRun) currentRun[counter[1]] = Number(counter[2]);
      continue;
    }
    const failed = /^\s*✖ (.+?)(?: \([\d.]+m?s\))?$/u.exec(line) ?? /^\s*not ok \d+ - (.+)$/u.exec(line);
    if (failed && failed[1] !== "failing tests:" && !/ # (?:TODO|SKIP)\b/u.test(line) && !failedTests.includes(failed[1])) failedTests.push(failed[1]);
    if (/ELIFECYCLE|ERR_PNPM_/u.test(line)) pnpmErrors.push(line.trim());
  }
  const totals = Object.fromEntries(NODE_TEST_COUNTERS.map((key) => [key, testRuns.reduce((sum, run) => sum + run[key], 0)]));
  const failedStep = exitCode !== null && exitCode !== 0 ? started.at(-1) ?? null : null;
  return {
    exitCode,
    steps: steps.map((name) => ({ name, status: stepStatus(name, { started, failedStep, exitCode }) })),
    testRuns,
    totals,
    failedTests: failedTests.map(redactTokens),
    pnpmErrors: pnpmErrors.map(redactTokens),
  };
}

const TEST_FILE = /(?:^|\/)tests\/|\.test\.[cm]?[jt]sx?$/u;
const TEST_NAME = /^\s*(?:await\s+)?(?:t\.)?test\(\s*(["'`])((?:\\.|(?!\1).)*)\1/u;

export function summarizeChangedTests(diffText) {
  const files = new Map();
  let current = null;
  for (const line of diffText.split(/\r?\n/u)) {
    const header = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (header) {
      current = TEST_FILE.test(header[2]) ? { file: header[2], status: "modified", added: [], removed: [] } : null;
      if (current) files.set(current.file, current);
      continue;
    }
    if (current === null) continue;
    if (line.startsWith("new file mode")) current.status = "added";
    else if (line.startsWith("deleted file mode")) current.status = "deleted";
    else if (/^[+-]/u.test(line) && !/^(?:\+\+\+|---) /u.test(line)) {
      const name = TEST_NAME.exec(line.slice(1));
      if (name) (line.startsWith("+") ? current.added : current.removed).push(name[2]);
    }
  }
  return [...files.values()].sort((a, b) => a.file.localeCompare(b.file));
}

const CHANGE_LABELS = Object.freeze({ added: "追加", modified: "変更", deleted: "削除" });

function renderChangedTests(changedTests, base) {
  if (changedTests === null) return ["- 追加・変更したテスト: 比較の起点を取れない（`--base <ref>` で指定する）。手で埋める"];
  const heading = `- 追加・変更したテスト（${base} からの差分）:`;
  if (changedTests.length === 0) return [`${heading} なし`];
  return [heading, ...changedTests.map((entry) => {
    const names = [
      ...(entry.added.length > 0 ? [`追加${entry.added.map((name) => `「${name}」`).join("")}`] : []),
      ...(entry.removed.length > 0 ? [`削除${entry.removed.map((name) => `「${name}」`).join("")}`] : []),
    ];
    return `  - \`${entry.file}\`（${CHANGE_LABELS[entry.status]}）${names.length > 0 ? `: ${names.join("、")}` : ""}`;
  })];
}

function verifyOutcome(verify) {
  if (verify.exitCode === null) return "終了コード未指定（`--verify-exit` で渡す。成功として扱わない）";
  return verify.exitCode === 0 ? "終了コード 0（成功）" : `終了コード ${verify.exitCode}（失敗）`;
}

function renderTestResults(verify, verifyLog) {
  if (!verify) return ["- [ ] `pnpm verify` のログを渡していない（`--verify-log` で渡す。未実行として扱う）"];
  const checked = verify.exitCode === 0 ? "x" : " ";
  const lines = [
    `- [${checked}] \`pnpm verify\`: ${verifyOutcome(verify)}。ログ \`${verifyLog}\``,
    `- 検査: ${verify.steps.map((step) => `${step.name} ${step.status}`).join("、")}`,
  ];
  if (verify.testRuns.length === 0) lines.push("- テスト件数: ログに node --test の集計がない");
  else {
    const runs = verify.testRuns.map((run) => `${run.script ?? "不明"} ${run.tests}`).join("、");
    lines.push(`- テスト件数: ${verify.totals.tests} 件（成功 ${verify.totals.pass} / 失敗 ${verify.totals.fail} / スキップ ${verify.totals.skipped}）。内訳 ${runs}`);
  }
  if (verify.failedTests.length > 0 || verify.pnpmErrors.length > 0) {
    lines.push("- 失敗した検査:", ...[...verify.failedTests, ...verify.pnpmErrors].map((entry) => `  - \`${entry}\``));
  } else lines.push("- 失敗した検査: なし");
  return lines;
}

function tableCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function renderScenario(entry, root) {
  const { result, directory } = entry;
  const relative = path.relative(root, directory);
  const lines = [
    `#### ${result.scenario}（${result.status === "passed" ? "成功" : "失敗"}、${result.viewport.width}x${result.viewport.height}）`,
    "",
    `- 証跡: \`${relative}/summary.md\``,
    ...(result.retakeOf ? [`- 撮り直し: 判定に使わない（判定した実行は \`${result.retakeOf}\`）`] : []),
    ...(result.recording ? [`- trace と動画: \`${[result.recording.trace, ...result.recording.videos].join("`・`")}\`（summary.md と同じ場所）`] : []),
    `- コンソールエラー: ${result.consoleErrors.length} 件 / 5xx 応答: ${result.serverErrors.length} 件`,
    ...(result.axe ? [`- ${axeTotalLine(result)}。一覧は \`pnpm drive axe\``] : []),
    "",
    "| # | 操作 | 画面 | URL | スクリーンショット |",
    "|---|---|---|---|---|",
    ...result.steps.map((step, index) => `| ${index + 1} | ${tableCell(step.name)} | ${tableCell(step.screen ?? "—")} | \`${tableCell(redactTokens(step.url))}\` | \`${step.screenshot}\` |`),
  ];
  if (result.consoleErrors.length > 0 || result.serverErrors.length > 0) {
    lines.push("", ...[...result.consoleErrors, ...result.serverErrors].map((item) => `- \`${redactTokens(item)}\``));
  }
  if (result.error) lines.push("", `- 失敗: \`${redactTokens(String(result.error).split("\n")[0])}\``);
  return lines;
}

export function renderReport({ run, scenarios, verify, verifyLog = null, changedTests = null, base = "origin/main", root = repositoryRoot }) {
  const commit = `\`${run.git.head}\`${run.git.dirty ? "（起動時に未コミットの変更あり）" : ""}`;
  const screenshots = scenarios.flatMap(({ result, directory }) => [
    ...result.steps.map((step) => `${path.relative(root, directory)}/${step.screenshot}`),
    ...(result.status === "passed" || result.failureScreenshot === null ? [] : [`${path.relative(root, directory)}/${FAILURE_SCREENSHOT}`]),
  ]);
  const lines = [
    "## 検証成果物",
    "",
    `\`pnpm drive report\` で生成した。run \`${run.runId}\` / コミット ${commit}。`,
    "",
    "### テスト結果",
    "",
    ...renderTestResults(verify, verifyLog),
    ...renderChangedTests(changedTests, base),
    "",
    "### 操作手順と結果",
    "",
  ];
  if (scenarios.length === 0) lines.push("- この run にシナリオの証跡がない（`pnpm drive run <シナリオ>` で作る）");
  else lines.push(...scenarios.flatMap((entry) => [...renderScenario(entry, root), ""]));
  lines.push(
    `- run / コミット: \`${run.runId}\` / ${commit}`,
    "- 未対応の入口と理由:",
    "",
    "### スクリーンショット",
    "",
    "- [ ] 画面の変更はない",
    "- [ ] 変更した画面のスクリーンショットを付けた（変更前と後、幅 1280 と 320）",
    "",
    "画像は Git に入れない。添付は docs/github.md の「検証成果物」に従う。この run で撮ったもの:",
    "",
    ...(screenshots.length > 0 ? screenshots.map((file) => `- \`${file}\``) : ["- なし"]),
    "",
    "### 状態遷移図",
    "",
    "- [ ] 状態や画面遷移の変更はない",
    "- [ ] 変更した状態遷移を Mermaid で示した（図の正本が docs/ にあればリンクする）",
  );
  return `${lines.join("\n")}\n`;
}

async function evidenceDirectories(options) {
  if (options.evidence !== undefined) {
    const directories = String(options.evidence).split(",");
    if (directories.some((directory) => directory.trim() === "")) throw new Error(`--evidence に空の要素がある: "${options.evidence}"。証跡のディレクトリをカンマで区切って渡す`);
    const resolved = directories.map((directory) => path.resolve(directory));
    if (new Set(resolved).size < resolved.length) throw new Error(`--evidence に同じディレクトリが2回ある: "${options.evidence}"。同じ実行を2回数えないように、1つずつ渡す`);
    return resolved.map((directory) => ({ directory, label: "--evidence" }));
  }
  const run = readRun(options["run-id"]);
  return [{ directory: run.evidenceDirectory, label: `run ${run.runId} の証跡` }];
}

async function readResultsFrom(options) {
  const results = [];
  for (const { directory, label } of await evidenceDirectories(options)) {
    const entries = readEvidenceResults(directory, label);
    if (entries.length === 0) throw unreadableInput(label, directory, "シナリオの result.json が1件もない");
    results.push(...entries.map(({ result }) => result));
  }
  return results;
}

export async function writeDurations(options, names) {
  if (options.out === true || options.out === "") throw new Error("--out は書き出すファイルのパスを指定する");
  const { table, unlisted, kept } = updatedDurations(names, await readResultsFrom(options));
  const text = `${JSON.stringify(table, null, 2)}\n`;
  if (options.out === undefined) process.stdout.write(text);
  else await writeFile(path.resolve(options.out), text);
  if (kept.length > 0) console.error(`測った回数が足りず、表の秒を変えなかったシナリオ（${REMEASURE_RUNS} 回以上要る）: ${kept.map(({ name, runs }) => `${name} ${runs} 回`).join("、")}`);
  if (unlisted.length > 0) throw new Error(`所要時間の表にないシナリオ: ${unlisted.join("、")}。撮り直しと --axe を除いて、成功した実行が1回要る`);
}

async function durations(options) {
  await writeDurations(options, await listScenarioNames());
}

async function printAxeInventory(options) {
  process.stdout.write(renderAxeInventory(await readResultsFrom(options)));
}

function readScenarioResults(run) {
  return readEvidenceResults(run.evidenceDirectory, `run ${run.runId} の証跡`);
}

function readEvidenceResults(evidenceDirectory, label) {
  const entries = [];
  for (const entry of requireInput(label, evidenceDirectory, { kind: "directory" })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const directory = path.join(evidenceDirectory, entry.name);
    const result = readScenarioResult(label, directory);
    if (result !== null) entries.push({ directory, result });
  }
  return entries;
}

export function parseExitCode(value) {
  if (value === undefined) return null;
  if (!/^\d{1,3}$/u.test(String(value))) throw new Error(`--verify-exit は 0〜255 の整数で指定する: ${value}`);
  return Number(value);
}

function git(args, root) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

export async function collectChangedTests(base, { root = repositoryRoot } = {}) {
  const mergeBase = git(["merge-base", base, "HEAD"], root)?.trim();
  if (!mergeBase) return null;
  const tracked = git(["diff", "--no-color", "--no-ext-diff", "--no-renames", "-U0", mergeBase], root);
  const untracked = git(["ls-files", "--others", "--exclude-standard"], root);
  if (tracked === null || untracked === null) return null;
  const created = await Promise.all(untracked.split("\n").filter((file) => TEST_FILE.test(file)).map(async (file) => {
    const lines = (await readFile(path.join(root, file), "utf8")).split("\n").map((line) => `+${line}`);
    return [`diff --git a/${file} b/${file}`, "new file mode 100644", "--- /dev/null", `+++ b/${file}`, ...lines].join("\n");
  }));
  return summarizeChangedTests([tracked, ...created].join("\n"));
}

export function parseVerifyLog(text, options) {
  const summary = summarizeVerifyLog(text, options);
  const failedEarly = options.exitCode !== null && options.exitCode !== 0;
  if (!failedEarly && summary.testRuns.length === 0 && summary.steps.every(({ status }) => status === "未実行")) {
    throw new Error("pnpm verify の出力に見えない（手順の開始行もテストの件数もない）。最初の手順で失敗したログなら --verify-exit に終了コードを渡す");
  }
  return summary;
}

async function report(options) {
  const exitCode = parseExitCode(options["verify-exit"]);
  let verify = null;
  let verifyLog = null;
  if (options["verify-log"] !== undefined) {
    if (typeof options["verify-log"] !== "string") throw new Error("--verify-log にはログのファイルを渡す");
    const logFile = path.resolve(options["verify-log"]);
    const { scripts } = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
    verify = requireInput("--verify-log", logFile, { kind: "bytes", parse: (bytes) => parseVerifyLog(bytes.toString("utf8"), { scripts, exitCode }) });
    verifyLog = path.relative(repositoryRoot, logFile);
  }
  const run = readRun(options["run-id"]);
  const base = typeof options.base === "string" ? options.base : "origin/main";
  const changedTests = await collectChangedTests(base);
  process.stdout.write(renderReport({ run, scenarios: readScenarioResults(run), verify, verifyLog, changedTests, base }));
}

async function killGroup(pid) {
  if (!isAlive(pid)) return "既に終了";
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    process.kill(pid, "SIGTERM");
  }
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && isAlive(pid)) await new Promise((resolve) => { setTimeout(resolve, 200); });
  if (isAlive(pid)) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      process.kill(pid, "SIGKILL");
    }
    return "SIGKILL";
  }
  return "SIGTERM";
}

export async function cleanup(options) {
  const run = readRun(options["run-id"]);
  const stopped = {};
  for (const [name, pid] of Object.entries(run.processes)) stopped[name] = await killGroup(pid);
  await rm(run.stateDirectory, { recursive: true, force: true });
  run.cleanedAt = new Date().toISOString();
  run.stopped = stopped;
  await writeRun(run);
  console.log(JSON.stringify({ runId: run.runId, stopped, evidenceDirectory: run.evidenceDirectory, logsDirectory: run.logsDirectory }, null, 2));
}

function listRuns() {
  const ids = runNames();
  if (ids.length === 0) {
    console.log("run はない");
    return;
  }
  for (const id of ids) {
    const run = readInput(runPaths(id).runFile, RUN_RECORD);
    if (run.status === "found") console.log(`${id}\t${run.value.cleanedAt ? "cleanup済み" : "起動中"}\t${run.value.webOrigin}\t${run.value.git.head.slice(0, 12)}`);
    else console.log(`${id}\t${run.status === "missing" ? "run.json がない" : `run.json を読めない: ${run.reason}`}`);
    if (run.status === "unreadable") process.exitCode = 1;
  }
}

const HELP = `使い方: node scripts/verify-app.mjs <command> [options]

  launch     [--run-id ID] [--api-port 18787] [--web-port 15173] [--synthetic [--dispatch-hold] | --ai-env]
  doctor     [--run-id ID]
  seed-user  [--run-id ID] [--email E] [--password P] [--name N] [--verified] [--garden 園名] [--role owner|admin|member] [--without-external-ai]
  run        <scenario> [--run-id ID] [--viewport 320x640 | --device iphone-6.9|ipad-13 | --matrix ID] [--as EMAIL] [--record] [--axe]
  report     [--run-id ID] [--verify-log FILE] [--verify-exit N] [--base origin/main]
  suite      [--run-id ID] [--api-port 18787] [--web-port 15173] [--shard N/M] [--axe]
  matrix     [--run-id ID] [--api-port 18787] [--web-port 15173] [--rows ID[,ID]]
  cleanup    [--run-id ID]
  durations  [--run-id ID | --evidence DIR[,DIR]] [--out FILE]
  axe        [--run-id ID | --evidence DIR[,DIR]]
  list

--synthetic は確認メールと招待をrun専用のローカル受信箱へ書き、--ai-env と同じ env（${AI_ENV_NAMES.join("・")}）に合成Providerの設定を入れて、Worker が受け付けるAI機能をすべて合成Providerで実行できるようにする。
--dispatch-hold は合成モードの Worker に、AI の結果の保存を手前で止める窓口（scripts/dispatch-hold.mjs）を足す。T-STREAM-01 の測定（scripts/sse-recovery.mjs）が実行中の Run を作るのに使う。止めていなければ挙動は変わらない。
--ai-env は deploy と同じ入口のまま、呼び出し元の環境変数 ${AI_ENV_NAMES.join("・")} をAPIへ渡してAI生成を受け付ける。
--record は Playwright の trace（${TRACE_FILE}）と動画（video.webm）を証跡に足す。https://trace.playwright.dev に落とすか npx playwright show-trace <証跡>/${TRACE_FILE} で開く。trace と動画は入力値・Cookie・確認 Token を伏せずに含むので、合成モードの使い捨ての利用者以外で撮った証跡は共有しない。
--device は scripts/drive-devices.mjs の端末（App Store の画面写真の枠）の画面の大きさ・画素の倍率・タッチで撮る。--viewport とは同時に使わない。
--matrix は scripts/release-matrix.mjs の行（${RELEASE_MATRIX.map((row) => row.id).join("・")}）のブラウザ（Chromium か WebKit）と Playwright の端末の模擬（UA・画面・倍率・タッチ）で回す。
matrix は合成モードで起動し、リリースマトリクスの各行で ${RELEASE_MATRIX_SCENARIO} を回して表を evidence/${MATRIX_REPORT_FILE} と標準出力に出し、必ず cleanup する。1行でも失敗したら終了コード 1。失敗した行は ${RETAKE_LIMIT} 本まで --record で撮り直す（判定に使わない）。--rows で行を絞る（同じ行は重ねない）。WebKit の行は \`playwright install --with-deps webkit\` 済みのブラウザが要る（docs/release-matrix.md）。
--axe は各 step で axe-core の a11y 検査を走らせ、違反を <step>.axe.json に保存して summary.md に件数を出す。違反があっても失敗にしない。既定はオフで、CI の drive では走らせない。axe は run の証跡（撮り直しを除く）から規則と画面ごとの違反の一覧を Markdown で出す。
suite は合成モードで起動し、owner を seed して全シナリオを順に回し、必ず cleanup する。1本でも失敗したら終了コード 1。判定を出したあと、失敗したシナリオを ${RETAKE_LIMIT} 本まで --record で撮り直す（判定に使わない。撮り直しの目安が suite の開始から ${RETAKE_BUDGET_MS / 60000} 分の枠に収まらなければ省く）。--shard N/M は scripts/drive-durations.json の所要時間で全シナリオを M 組に均等に分け、N 組目だけを回す。durations は run（または CI の artifact を展開した evidence。カンマで複数）の成功したシナリオの所要時間を入れた表の JSON を出す。表にないシナリオは1回で足し、表にあるシナリオは ${REMEASURE_RUNS} 回以上測ったときだけ中央値で置き換える（1回だと実行機の速さの差が表に混ざる）。表の更新は --out scripts/drive-durations.json で書く（> で書くと、読む前に表が空になって止まる）。CI の Drive scenarios (N/M) はこれを使い、証跡を artifact に残す（docs/verification.md）。
report は run の証跡と pnpm verify のログから PR 本文の「検証成果物」を Markdown で標準出力へ出す。追加・変更したテストは --base（既定は origin/main）との merge-base からの差分で出す。verify は実行しない。
--run-id を省略すると最新の run を使う。証跡は ${runsDirectory}/<run>/evidence/ に残り、cleanup では消さない。`;

function runCommand(options, positional) {
  if (!positional[0]) throw new Error("シナリオ名を指定する");
  return runScenario(positional[0], options);
}

const COMMANDS = Object.freeze({
  launch,
  doctor,
  "seed-user": seedUser,
  run: runCommand,
  report,
  suite,
  matrix,
  cleanup,
  durations,
  axe: printAxeInventory,
  list: listRuns,
});

async function main(argv) {
  const { command, positional, options } = parseArgs(argv);
  assertKnownOptions(command, options);
  if (options.help !== undefined) return console.log(HELP);
  if (Object.hasOwn(COMMANDS, command)) return COMMANDS[command](options, positional);
  console.log(HELP);
  if (command !== "help") process.exitCode = 64;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(exitWithoutAbandonedScenarios);
}
