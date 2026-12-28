import path from "node:path";

import { optionalInput } from "./cli-input.mjs";
import { isNonBlankText } from "./text-value.mjs";

export const VERIFY_APP_D1_PATH = "/api/__verify-app/d1";
export const VERIFY_APP_D1_TOKEN_VAR = "VERIFY_APP_D1_TOKEN";
export const AI_KEY_ENCRYPTION_KEY_VAR = "AI_KEY_ENCRYPTION_KEY_V1";
export const LOCAL_DEV_VARS_FILE = ".dev.vars.development";
export const VERIFY_APP_D1_TIMEOUT_MS = 30_000;

export function isVerifyAppD1Request(request) {
  return new URL(request.url).pathname === VERIFY_APP_D1_PATH;
}

function sameText(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export function isVerifyAppAuthorized(request, env) {
  const token = env[VERIFY_APP_D1_TOKEN_VAR];
  return typeof token === "string" && token !== "" && sameText(request.headers.get("authorization") ?? "", `Bearer ${token}`);
}

function statementsOf(body) {
  const statements = body?.statements;
  if (!Array.isArray(statements) || statements.length === 0) return null;
  return statements.every(isNonBlankText) ? statements : null;
}

export async function handleVerifyAppD1(request, env) {
  if (request.method !== "POST") return Response.json({ error: "POST だけを受ける" }, { status: 405 });
  if (!isVerifyAppAuthorized(request, env)) return Response.json({ error: "run の D1 トークンが合わない" }, { status: 403 });
  const statements = statementsOf(await request.json().catch(() => null));
  if (statements === null) return Response.json({ error: "statements は空でない SQL 文字列の配列にする" }, { status: 400 });
  try {
    const results = await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
    return Response.json(results.map((result) => result.results));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export function withVerifyAppD1(worker) {
  return {
    ...worker,
    fetch(request, env, context) {
      return isVerifyAppD1Request(request) ? handleVerifyAppD1(request, env) : worker.fetch(request, env, context);
    },
  };
}

export function localDevVars({ authSecret, d1Token, aiKeyEncryptionKey = null }) {
  const vars = { AUTH_SECRET: authSecret, [VERIFY_APP_D1_TOKEN_VAR]: d1Token, ...(aiKeyEncryptionKey === null ? {} : { [AI_KEY_ENCRYPTION_KEY_VAR]: aiKeyEncryptionKey }) };
  return Object.entries(vars).map(([name, value]) => `${name}=${value}\n`).join("");
}

export function readD1Token(run) {
  const file = path.join(run.stateDirectory, LOCAL_DEV_VARS_FILE);
  const source = optionalInput(`run ${run.runId} の D1 の窓口`, file, { kind: "text" });
  const prefix = `${VERIFY_APP_D1_TOKEN_VAR}=`;
  const token = source?.split("\n").find((line) => line.startsWith(prefix))?.slice(prefix.length) ?? "";
  if (token === "") throw new Error(`run ${run.runId} の ${file} に D1 のトークンがない（cleanup 済みか、D1 の窓口を持たない古い run）。launch し直す。`);
  return token;
}

export async function executeLocalD1(run, statements, { timeoutMs = VERIFY_APP_D1_TIMEOUT_MS } = {}) {
  const token = readD1Token(run);
  const response = await fetch(`${run.apiOrigin}${VERIFY_APP_D1_PATH}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", connection: "close" },
    body: JSON.stringify({ statements }),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((error) => {
    throw new Error(`ローカルD1の窓口（run ${run.runId}、${statements.length}文）に届かないか、${timeoutMs}ms 以内に応答がない: ${error.message}`, { cause: error });
  });
  if (!response.ok) throw new Error(`ローカルD1の操作が失敗した（HTTP ${response.status}）:\n${await response.text()}`);
  return response.json();
}
