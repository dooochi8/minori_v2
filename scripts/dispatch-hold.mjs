import { isVerifyAppAuthorized, readD1Token } from "./verify-app-d1.mjs";

export const DISPATCH_HOLD_PATH = "/api/__verify-app/dispatch-hold";
export const DISPATCH_SETTLEMENT_SQL_PREFIX = "UPDATE ai_runs SET status = CASE WHEN ?7 = 1 THEN 'cancelled' WHEN ?1 = 'completed'";

export function isDispatchSettlementSql(sql) {
  return typeof sql === "string" && sql.startsWith(DISPATCH_SETTLEMENT_SQL_PREFIX);
}

export const DISPATCH_HOLD_POLL_MS = 25;
export const DISPATCH_HOLD_MAX_MS = 90_000;
export const HOLD_ALL = "all";

export function createDispatchHold({ wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), now = Date.now } = {}) {
  let target = null;
  let expiresAt = 0;
  const waiting = new Map();
  let released = 0;
  let expired = 0;
  const holds = (runId) => target !== null && (target === HOLD_ALL || target === runId) && now() < expiresAt;
  return {
    state: () => ({ holding: target, waiting: Object.fromEntries(waiting), released, expired }),
    hold(runId = HOLD_ALL) {
      target = runId;
      expiresAt = now() + DISPATCH_HOLD_MAX_MS;
    },
    release() { target = null; },
    async pass(runId) {
      if (!holds(runId)) return;
      waiting.set(runId, (waiting.get(runId) ?? 0) + 1);
      try {
        while (holds(runId)) await wait(DISPATCH_HOLD_POLL_MS);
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

export const SETTLEMENT_RUN_ID_INDEX = 5;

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

async function control(request, env, hold) {
  if (!isVerifyAppAuthorized(request, env)) return Response.json({ error: "run の D1 トークンが合わない" }, { status: 403 });
  if (request.method === "GET") return Response.json(hold.state());
  if (request.method !== "POST") return Response.json({ error: "GET か POST だけを受ける" }, { status: 405 });
  const body = await request.json().catch(() => null);
  if (body?.action === "hold" && (body.runId === undefined || (typeof body.runId === "string" && body.runId !== ""))) hold.hold(body.runId);
  else if (body?.action === "release") hold.release();
  else return Response.json({ error: "action は hold（runId は省略か空でない文字列）か release にする" }, { status: 400 });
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
  };
}

export async function controlDispatchHold(run, action, runId) {
  const token = await readD1Token(run);
  const response = await fetch(`${run.apiOrigin}${DISPATCH_HOLD_PATH}`, {
    method: action === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", connection: "close" },
    ...(action === undefined ? {} : { body: JSON.stringify(runId === undefined ? { action } : { action, runId }) }),
  });
  if (!response.ok) throw new Error(`dispatch の保留の窓口が HTTP ${response.status} を返した（合成モードで launch した run か確かめる）: ${await response.text()}`);
  return response.json();
}
