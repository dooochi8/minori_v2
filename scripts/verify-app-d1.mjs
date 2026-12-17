export const VERIFY_APP_D1_PATH = "/api/__verify-app/d1";
export const VERIFY_APP_D1_TOKEN_VAR = "VERIFY_APP_D1_TOKEN";

export function isVerifyAppD1Request(request) {
  return new URL(request.url).pathname === VERIFY_APP_D1_PATH;
}

function authorized(request, token) {
  return typeof token === "string" && token !== "" && request.headers.get("authorization") === `Bearer ${token}`;
}

function statementsOf(body) {
  const statements = body?.statements;
  if (!Array.isArray(statements) || statements.length === 0) return null;
  return statements.every((statement) => typeof statement === "string" && statement.trim() !== "") ? statements : null;
}

export async function handleVerifyAppD1(request, env) {
  if (request.method !== "POST") return Response.json({ error: "POST だけを受ける" }, { status: 405 });
  if (!authorized(request, env[VERIFY_APP_D1_TOKEN_VAR])) return Response.json({ error: "run の d1Token が合わない" }, { status: 403 });
  const statements = statementsOf(await request.json().catch(() => null));
  if (statements === null) return Response.json({ error: "statements は空でない SQL 文字列の配列にする" }, { status: 400 });
  try {
    const results = await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
    return Response.json(results.map((result) => ({ results: result.results })));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function executeLocalD1(run, statements) {
  if (typeof run.d1Token !== "string") throw new Error(`run ${run.runId} は D1 の入口を持たない古い run。launch し直す。`);
  const response = await fetch(`${run.apiOrigin}${VERIFY_APP_D1_PATH}`, {
    method: "POST",
    headers: { authorization: `Bearer ${run.d1Token}`, "content-type": "application/json", connection: "close" },
    body: JSON.stringify({ statements }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`ローカルD1の操作が失敗した（HTTP ${response.status}）:\n${body}`);
  return body;
}
