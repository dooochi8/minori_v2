import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { LOCAL_DEV_VARS_FILE, VERIFY_APP_D1_PATH, VERIFY_APP_D1_TOKEN_VAR, executeLocalD1, handleVerifyAppD1, isVerifyAppD1Request, localDevVars, withVerifyAppD1 } from "../scripts/verify-app-d1.mjs";

const TOKEN = "test-token";

function fakeDatabase(answer = (statement) => [{ statement }]) {
  const batches = [];
  return {
    batches,
    prepare: (statement) => ({ statement }),
    async batch(prepared) {
      batches.push(prepared.map(({ statement }) => statement));
      return prepared.map(({ statement }) => ({ results: answer(statement), success: true, meta: {} }));
    },
  };
}

function d1Request({ method = "POST", token = TOKEN, body = { statements: ["SELECT 1;"] } } = {}) {
  return new Request(`http://127.0.0.1:18787${VERIFY_APP_D1_PATH}`, {
    method,
    headers: { "content-type": "application/json", ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
}

async function withStateDirectory(token, exercise) {
  const stateDirectory = await mkdtemp(path.join(tmpdir(), "verify-app-d1-"));
  try {
    if (token !== null) await writeFile(path.join(stateDirectory, LOCAL_DEV_VARS_FILE), localDevVars({ authSecret: "test-secret", d1Token: token }));
    await exercise(stateDirectory);
  } finally {
    await rm(stateDirectory, { recursive: true, force: true });
  }
}

async function withServer(respond, exercise) {
  const server = createServer(respond);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  try {
    await exercise(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  }
}

function d1Server(DB) {
  return async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const request = new Request(`http://127.0.0.1${incoming.url}`, { method: incoming.method, headers: incoming.headers, body: Buffer.concat(chunks) });
    const response = await handleVerifyAppD1(request, { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN });
    outgoing.writeHead(response.status, { "content-type": "application/json" }).end(await response.text());
  };
}

async function withD1Run({ DB, fileToken = TOKEN, respond = d1Server(DB) }, exercise) {
  await withStateDirectory(fileToken, (stateDirectory) => withServer(respond, (apiOrigin) => exercise({ runId: "r1", apiOrigin, stateDirectory })));
}

test("D1 の窓口は決まったパスだけを受け、API の経路を横取りしない", () => {
  assert.equal(isVerifyAppD1Request(d1Request()), true);
  assert.equal(isVerifyAppD1Request(new Request("http://127.0.0.1:18787/api/health")), false);
  assert.equal(isVerifyAppD1Request(new Request(`http://127.0.0.1:18787${VERIFY_APP_D1_PATH}/x`)), false);
});

test("窓口を足した入口は、窓口だけを受け、ほかの要求と scheduled は元の Worker に渡す", async () => {
  const calls = [];
  const worker = {
    fetch: (request, env, context) => { calls.push(["fetch", new URL(request.url).pathname, env, context]); return new Response("api"); },
    scheduled: (controller) => { calls.push(["scheduled", controller.cron]); },
  };
  const wrapped = withVerifyAppD1(worker);
  const DB = fakeDatabase();
  const env = { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN };
  assert.equal(await (await wrapped.fetch(new Request("http://127.0.0.1:18787/api/health"), env, "context")).text(), "api");
  assert.equal((await wrapped.fetch(d1Request(), env, "context")).status, 200);
  wrapped.scheduled({ cron: "0 * * * *" });
  assert.deepEqual(calls, [["fetch", "/api/health", env, "context"], ["scheduled", "0 * * * *"]]);
  assert.deepEqual(DB.batches, [["SELECT 1;"]]);
});

test("D1 の窓口は文を1つのバッチで API と同じ D1 に流し、文ごとの行を返す", async () => {
  const DB = fakeDatabase();
  const response = await handleVerifyAppD1(d1Request({ body: { statements: ["DELETE FROM a;", "SELECT 2;"] } }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN });
  assert.equal(response.status, 200);
  assert.deepEqual(DB.batches, [["DELETE FROM a;", "SELECT 2;"]]);
  assert.deepEqual(await response.json(), [[{ statement: "DELETE FROM a;" }], [{ statement: "SELECT 2;" }]]);
});

test("D1 の窓口はトークンがない・違う・長さだけ同じ・空の設定、POST 以外を拒否し、D1 に触れない", async () => {
  const DB = fakeDatabase();
  const cases = [
    [d1Request({ token: null }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN }, 403],
    [d1Request({ token: "other-token" }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN }, 403],
    [d1Request({ token: "test-tokem" }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN }, 403],
    [d1Request({ token: "undefined" }), { DB }, 403],
    [d1Request({ token: "" }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: "" }, 403],
    [d1Request({ method: "GET" }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN }, 405],
  ];
  for (const [request, env, status] of cases) assert.equal((await handleVerifyAppD1(request, env)).status, status);
  assert.deepEqual(DB.batches, []);
});

test("D1 の窓口は文の配列でない本文を 400 で拒否する", async () => {
  const DB = fakeDatabase();
  for (const body of ["{", { statements: [] }, { statements: "SELECT 1;" }, { statements: ["SELECT 1;", " "] }, { statements: [1] }, {}]) {
    assert.equal((await handleVerifyAppD1(d1Request({ body }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN })).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(DB.batches, []);
});

test("seed は run のトークンで窓口へ文を送り、文ごとの行を受け取る", async () => {
  const DB = fakeDatabase((statement) => (statement.startsWith("SELECT") ? [{ accounts: 1 }] : []));
  await withD1Run({ DB }, async (run) => {
    const rows = await executeLocalD1(run, ["UPDATE user SET email_verified = 1;", "SELECT COUNT(*) AS accounts FROM user;"]);
    assert.deepEqual(rows, [[], [{ accounts: 1 }]]);
    assert.deepEqual(DB.batches, [["UPDATE user SET email_verified = 1;", "SELECT COUNT(*) AS accounts FROM user;"]]);
  });
});

test("D1 の失敗は 500 と D1 の文言で返し、seed 側はその文言で落ちる", async () => {
  const DB = { prepare: (statement) => ({ statement }), batch: async () => { throw new Error("D1_ERROR: no such table: nothing"); } };
  await withD1Run({ DB }, async (run) => {
    await assert.rejects(executeLocalD1(run, ["SELECT * FROM nothing;"]), /HTTP 500[\s\S]*no such table: nothing/u);
  });
  await withD1Run({ DB: fakeDatabase(), fileToken: "other-token" }, async (run) => {
    await assert.rejects(executeLocalD1(run, ["SELECT 1;"]), /HTTP 403/u);
  });
});

test("窓口が応答しないとき、seed は時間切れで run と文の数を示して止まる", async () => {
  await withD1Run({ respond: () => undefined }, async (run) => {
    await assert.rejects(executeLocalD1(run, ["SELECT 1;", "SELECT 2;"], { timeoutMs: 50 }), /run r1、2文[\s\S]*50ms 以内に応答がない/u);
  });
});

test("トークンのない run（cleanup 済みや古い run）は、送る前に launch し直すよう止める", async () => {
  let requests = 0;
  await withD1Run({ fileToken: null, respond: (incoming, outgoing) => { requests += 1; outgoing.end(); } }, async (run) => {
    await assert.rejects(executeLocalD1(run, ["SELECT 1;"]), /launch し直す/u);
  });
  assert.equal(requests, 0);
});
