import { isVerifyAppAuthorized, readD1Token } from "./verify-app-d1.mjs";

export const DISPATCH_HOLD_PATH = "/api/__verify-app/dispatch-hold";
export const DISPATCH_SETTLEMENT_SQL_PREFIX = "UPDATE ai_runs SET status = CASE WHEN ?7 = 1 THEN 'cancelled' WHEN ?1 = 'completed'";

export function isDispatchSettlementSql(sql) {
  return typeof sql === "string" && sql.startsWith(DISPATCH_SETTLEMENT_SQL_PREFIX);
}

export const DISPATCH_HOLD_POLL_MS = 25;

export function createDispatchHold({ wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) } = {}) {
  let holding = false;
  let waiting = 0;
  let released = 0;
  return {
    state: () => ({ holding, waiting, released }),
    hold() { holding = true; },
    release() { holding = false; },
    async pass() {
      if (!holding) return;
      waiting += 1;
      try {
        while (holding) await wait(DISPATCH_HOLD_POLL_MS);
      } finally {
        waiting -= 1;
        released += 1;
      }
    },
  };
}

function holdingDatabase(database, hold) {
  const settlements = new WeakSet();
  const mark = (statement) => {
    const bind = statement.bind.bind(statement);
    settlements.add(statement);
    statement.bind = (...values) => mark(bind(...values));
    return statement;
  };
  return new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => {
          const statement = target.prepare(sql);
          return isDispatchSettlementSql(sql) ? mark(statement) : statement;
        };
      }
      if (property === "batch") {
        return async (statements) => {
          if (statements.some((statement) => settlements.has(statement))) await hold.pass();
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
  if (body?.action === "hold") hold.hold();
  else if (body?.action === "release") hold.release();
  else return Response.json({ error: "action は hold か release にする" }, { status: 400 });
  return Response.json(hold.state());
}

export function withDispatchHold(worker, hold = createDispatchHold()) {
  return {
    ...worker,
    fetch(request, env, context) {
      if (new URL(request.url).pathname === DISPATCH_HOLD_PATH) return control(request, env, hold);
      return worker.fetch(request, { ...env, DB: holdingDatabase(env.DB, hold) }, context);
    },
  };
}

export async function controlDispatchHold(run, action) {
  const token = await readD1Token(run);
  const response = await fetch(`${run.apiOrigin}${DISPATCH_HOLD_PATH}`, {
    method: action === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", connection: "close" },
    ...(action === undefined ? {} : { body: JSON.stringify({ action }) }),
  });
  if (!response.ok) throw new Error(`dispatch の保留の窓口が HTTP ${response.status} を返した（合成モードで launch した run か確かめる）: ${await response.text()}`);
  return response.json();
}
