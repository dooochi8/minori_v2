import { isVerifyAppAuthorized, readD1Token } from "./verify-app-d1.mjs";

export const DISPATCH_HOLD_PATH = "/api/__verify-app/dispatch-hold";
export const DISPATCH_SETTLEMENT_SQL_PREFIX = "UPDATE ai_runs SET status = CASE WHEN ?7 = 1 THEN 'cancelled' WHEN ?1 = 'completed'";
export const SETTLEMENT_RUN_ID_PLACEHOLDER = "?6";
export const DISPATCH_HOLD_MAX_MS = 90_000;
const HOLD_POLL_MS = 25;
const HOLD_ALL = "all";
const SETTLEMENT_RUN_ID_INDEX = Number(SETTLEMENT_RUN_ID_PLACEHOLDER.slice(1)) - 1;

export function isDispatchSettlementSql(sql) {
  return typeof sql === "string" && sql.startsWith(DISPATCH_SETTLEMENT_SQL_PREFIX);
}

export function createDispatchHold({ wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), now = Date.now } = {}) {
  let target = null;
  let expiresAt = 0;
  const waiting = new Map();
  let released = 0;
  let expired = 0;
  const active = () => target !== null && now() < expiresAt;
  const holds = (runId) => active() && (target === HOLD_ALL || target === runId);
  return {
    state: () => ({ holding: active() ? target : null, waiting: Object.fromEntries(waiting), released, expired }),
    hold(runId = HOLD_ALL) {
      target = runId;
      expiresAt = now() + DISPATCH_HOLD_MAX_MS;
    },
    release() { target = null; },
    async pass(runId) {
      if (!holds(runId)) return;
      waiting.set(runId, (waiting.get(runId) ?? 0) + 1);
      try {
        while (holds(runId)) await wait(HOLD_POLL_MS);
        if (target !== null && now() >= expiresAt) expired += 1;
      } finally {
        const left = (waiting.get(runId) ?? 1) - 1;
        if (left === 0) waiting.delete(runId);
        else waiting.set(runId, left);
        released += 1;
      }
    },
  };
}

function holdingDatabase(database, hold) {
  const settlements = new WeakMap();
  const mark = (statement, runId) => {
    const bind = statement.bind.bind(statement);
    settlements.set(statement, runId);
    statement.bind = (...values) => mark(bind(...values), values[SETTLEMENT_RUN_ID_INDEX] ?? null);
    return statement;
  };
  return new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => {
          const statement = target.prepare(sql);
          return isDispatchSettlementSql(sql) ? mark(statement, null) : statement;
        };
      }
      if (property === "batch") {
        return async (statements) => {
          const settlement = statements.find((statement) => settlements.has(statement));
          if (settlement !== undefined) await hold.pass(settlements.get(settlement));
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function parseControlBody(body) {
  if (body?.action === "release") return { action: "release" };
  if (body?.action !== "hold") return null;
  if (body.runId === undefined) return { action: "hold" };
  return typeof body.runId === "string" && body.runId !== "" ? { action: "hold", runId: body.runId } : null;
}

async function control(request, env, hold) {
  if (!isVerifyAppAuthorized(request, env)) return Response.json({ error: "run の D1 トークンが合わない" }, { status: 403 });
  if (request.method === "GET") return Response.json(hold.state());
  if (request.method !== "POST") return Response.json({ error: "GET か POST だけを受ける" }, { status: 405 });
  const command = parseControlBody(await request.json().catch(() => null));
  if (command === null) return Response.json({ error: "action は hold（runId は省略か空でない文字列）か release にする" }, { status: 400 });
  if (command.action === "hold") hold.hold(command.runId);
  else hold.release();
  return Response.json(hold.state());
}

export function withDispatchHold(worker, hold = createDispatchHold()) {
  const wrapped = new WeakMap();
  const holdingEnv = (env) => {
    if (!wrapped.has(env)) wrapped.set(env, { ...env, DB: holdingDatabase(env.DB, hold) });
    return wrapped.get(env);
  };
  return {
    ...worker,
    fetch(request, env, context) {
      if (new URL(request.url).pathname === DISPATCH_HOLD_PATH) return control(request, env, hold);
      return worker.fetch(request, holdingEnv(env), context);
    },
    ...(typeof worker.scheduled === "function" ? { scheduled: (controller, env, context) => worker.scheduled(controller, holdingEnv(env), context) } : {}),
  };
}

async function callDispatchHold(run, init) {
  const token = await readD1Token(run);
  const response = await fetch(`${run.apiOrigin}${DISPATCH_HOLD_PATH}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", connection: "close" },
  });
  if (!response.ok) throw new Error(`dispatch の保留の窓口が HTTP ${response.status} を返した（\`launch --synthetic --dispatch-hold\` で起動した run か確かめる）: ${await response.text()}`);
  return response.json();
}

export function readDispatchHold(run) {
  return callDispatchHold(run, { method: "GET" });
}

export function setDispatchHold(run, command) {
  return callDispatchHold(run, { method: "POST", body: JSON.stringify(command) });
}
