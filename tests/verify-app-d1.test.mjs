import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { parseD1Json } from "../scripts/verify-app.mjs";
import { VERIFY_APP_D1_PATH, VERIFY_APP_D1_TOKEN_VAR, executeLocalD1, handleVerifyAppD1, isVerifyAppD1Request } from "../scripts/verify-app-d1.mjs";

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

async function withD1Server(DB, exercise) {
  const server = createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const request = new Request(`http://127.0.0.1${incoming.url}`, { method: incoming.method, headers: incoming.headers, body: Buffer.concat(chunks) });
    const response = await handleVerifyAppD1(request, { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN });
    outgoing.writeHead(response.status, { "content-type": "application/json" }).end(await response.text());
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  try {
    await exercise({ runId: "r1", apiOrigin: `http://127.0.0.1:${server.address().port}`, d1Token: TOKEN });
  } finally {
    await new Promise((resolve) => { server.close(resolve); });
  }
}

test("D1 の窓口は決まったパスだけを受け、API の経路を横取りしない", () => {
  assert.equal(isVerifyAppD1Request(d1Request()), true);
  assert.equal(isVerifyAppD1Request(new Request("http://127.0.0.1:18787/api/health")), false);
  assert.equal(isVerifyAppD1Request(new Request(`http://127.0.0.1:18787${VERIFY_APP_D1_PATH}/x`)), false);
});

test("D1 の窓口は文を1つのバッチで API と同じ D1 に流し、文ごとの結果を返す", async () => {
  const DB = fakeDatabase();
  const response = await handleVerifyAppD1(d1Request({ body: { statements: ["DELETE FROM a;", "SELECT 2;"] } }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN });
  assert.equal(response.status, 200);
  assert.deepEqual(DB.batches, [["DELETE FROM a;", "SELECT 2;"]]);
  assert.deepEqual(parseD1Json(await response.text()), [{ statement: "DELETE FROM a;" }, { statement: "SELECT 2;" }]);
});

test("D1 の窓口は run の d1Token がない・違う・空の設定、POST 以外を拒否し、D1 に触れない", async () => {
  const DB = fakeDatabase();
  const cases = [
    [d1Request({ token: null }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN }, 403],
    [d1Request({ token: "other-token" }), { DB, [VERIFY_APP_D1_TOKEN_VAR]: TOKEN }, 403],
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

test("D1 の失敗は 500 と D1 の文言で返し、seed 側はその文言で落ちる", async () => {
  const DB = { prepare: (statement) => ({ statement }), batch: async () => { throw new Error("D1_ERROR: no such table: nothing"); } };
  await withD1Server(DB, async (run) => {
    await assert.rejects(executeLocalD1(run, ["SELECT * FROM nothing;"]), /HTTP 500[\s\S]*no such table: nothing/u);
    await assert.rejects(executeLocalD1({ ...run, d1Token: "other-token" }, ["SELECT 1;"]), /HTTP 403/u);
  });
});

test("seed は API の窓口経由で文を送り、結果を wrangler の --json と同じ形で読める", async () => {
  const DB = fakeDatabase((statement) => (statement.startsWith("SELECT") ? [{ accounts: 1 }] : []));
  await withD1Server(DB, async (run) => {
    const body = await executeLocalD1(run, ["UPDATE user SET email_verified = 1;", "SELECT COUNT(*) AS accounts FROM user;"]);
    assert.equal(parseD1Json(body).at(-1).accounts, 1);
    assert.deepEqual(DB.batches, [["UPDATE user SET email_verified = 1;", "SELECT COUNT(*) AS accounts FROM user;"]]);
  });
});

test("D1 の入口を持たない古い run は、送る前に launch し直すよう止める", async () => {
  await assert.rejects(executeLocalD1({ runId: "old", apiOrigin: "http://127.0.0.1:9" }, ["SELECT 1;"]), /launch し直す/u);
});
