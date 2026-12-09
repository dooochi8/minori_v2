import assert from "node:assert/strict";
import test from "node:test";

import {
  allowlistPath,
  apiPrefix,
  collectImplementedOperations,
  compareOperations,
  contractPath,
  driftProblems,
  parseAllowlist,
  parseContractOperations,
  readAllowlistValue,
  readContractText,
  removableNotices,
} from "../scripts/api-contract-routes.mjs";

const realHandler = (context) => context.body(null, 204);
const passThrough = async (_context, next) => next();

function emptyAllowlist() {
  return { contractOnly: new Set(), implementationOnly: new Set() };
}

async function currentDrift(extendApp) {
  const [{ createApp }, contractText, allowlistValue] = await Promise.all([
    import("../apps/api/dist/index.js"),
    readContractText(),
    readAllowlistValue(),
  ]);
  const app = createApp();
  extendApp?.(app);
  const contract = parseContractOperations(contractText);
  const implemented = collectImplementedOperations(app.routes);
  const { allowlist, problems } = parseAllowlist(allowlistValue);
  assert.deepEqual(problems, []);
  return {
    contract,
    implemented,
    result: compareOperations({ contract: contract.operations, implemented: implemented.operations, allowlist }),
  };
}

test("現在の実装ルートと契約のずれは、許容表にあるものだけ", async (t) => {
  const { contract, implemented, result } = await currentDrift();

  assert.deepEqual(contract.unreadable, [], `${contractPath} の paths に読み取れない行がある`);
  assert.deepEqual(implemented.unsupported, [], "比べられない形のルートがある。:name 形式の引数だけで書く");
  assert.deepEqual(driftProblems(result), []);
  for (const notice of removableNotices(result)) t.diagnostic(notice);
});

test("契約にないルートを実装に1つ足すと失敗し、足し方を示す", async () => {
  const { result } = await currentDrift((app) => app.get(`${apiPrefix}/organizations/:organizationId/unlisted-report`, realHandler));

  assert.ok(driftProblems(result).includes(
    `契約にないルート GET /organizations/{organizationId}/unlisted-report が実装にある。${contractPath} に足すか、契約へ入れない理由を ${allowlistPath} の implementationOnly に書く`,
  ));
});

test("契約に未実装の操作が増えると失敗し、足し方を示す", () => {
  const result = compareOperations({
    contract: new Set(["GET /features", "POST /organizations/{organizationId}/reports"]),
    implemented: new Set(["GET /features"]),
    allowlist: emptyAllowlist(),
  });

  assert.deepEqual(driftProblems(result), [
    `契約の操作 POST /organizations/{organizationId}/reports が実装にない。実装するか、未実装の理由を ${allowlistPath} の contractOnly に書く`,
  ]);
});

test("許容表の項目が実装された・契約に入ったときは失敗せず、外せる項目として出す", () => {
  const result = compareOperations({
    contract: new Set(["POST /ai-runs/{runId}/cancel", "GET /organizations"]),
    implemented: new Set(["POST /ai-runs/{runId}/cancel", "GET /organizations"]),
    allowlist: {
      contractOnly: new Set(["POST /ai-runs/{runId}/cancel"]),
      implementationOnly: new Set(["GET /organizations"]),
    },
  });

  assert.deepEqual(driftProblems(result), []);
  assert.deepEqual(removableNotices(result), [
    `${allowlistPath} の contractOnly から外せる（ずれが解消した）: POST /ai-runs/{runId}/cancel`,
    `${allowlistPath} の implementationOnly から外せる（ずれが解消した）: GET /organizations`,
  ]);
});

test("許容表に契約にも実装にもない操作があれば、書き誤りか削除済みとして外せる項目に出す", () => {
  const result = compareOperations({
    contract: new Set(["GET /features"]),
    implemented: new Set(["GET /features"]),
    allowlist: {
      contractOnly: new Set(["GET /featurez"]),
      implementationOnly: new Set(["GET /removed"]),
    },
  });

  assert.deepEqual(driftProblems(result), []);
  assert.deepEqual(removableNotices(result), [
    `${allowlistPath} の contractOnly から外せる（契約にない。書き誤りか削除済み）: GET /featurez`,
    `${allowlistPath} の implementationOnly から外せる（実装にない。書き誤りか削除済み）: GET /removed`,
  ]);
});

test("/api/v1 の外、全メソッドの中間処理、next へ渡すだけの前処理は実装として数えない", () => {
  const implemented = collectImplementedOperations([
    { method: "GET", path: "/api/health", handler: realHandler },
    { method: "POST", path: "/api/auth/sign-in/email", handler: realHandler },
    { method: "ALL", path: `${apiPrefix}/*`, handler: passThrough },
    { method: "GET", path: `${apiPrefix}/ai-runs/:runId`, handler: passThrough },
    { method: "GET", path: `${apiPrefix}/drafts/:draftId`, handler: passThrough },
    { method: "GET", path: `${apiPrefix}/drafts/:draftId`, handler: realHandler },
  ]);

  assert.deepEqual([...implemented.operations], ["GET /drafts/{draftId}"]);
  assert.deepEqual(implemented.unsupported, []);
});

test("/api/v1 配下の全メソッドのハンドラや、制約つき・省略可の引数は比べられない形として出す", () => {
  const implemented = collectImplementedOperations([
    { method: "ALL", path: `${apiPrefix}/legacy`, handler: realHandler },
    { method: "GET", path: `${apiPrefix}/drafts/:draftId{[0-9]+}`, handler: realHandler },
    { method: "GET", path: `${apiPrefix}/files/:fileId?`, handler: realHandler },
  ]);

  assert.deepEqual([...implemented.operations], ["ALL /legacy"]);
  assert.deepEqual(implemented.unsupported, [
    `GET ${apiPrefix}/drafts/:draftId{[0-9]+}`,
    `GET ${apiPrefix}/files/:fileId?`,
  ]);
});

test("パスの引数名が契約と実装で違えば、ずれとして扱う", () => {
  const result = compareOperations({
    contract: new Set(["GET /drafts/{draftId}"]),
    implemented: collectImplementedOperations([{ method: "GET", path: `${apiPrefix}/drafts/:id`, handler: realHandler }]).operations,
    allowlist: emptyAllowlist(),
  });

  assert.deepEqual(result.contractOnly.unexpected, ["GET /drafts/{draftId}"]);
  assert.deepEqual(result.implementationOnly.unexpected, ["GET /drafts/{id}"]);
});

test("契約の paths から操作を読み、パス単位の項目と paths の外は操作にしない", () => {
  const { operations, unreadable } = parseContractOperations([
    "openapi: 3.1.0",
    "paths:",
    "  /drafts/{draftId}:",
    "    parameters:",
    "    - name: draftId",
    "      in: path",
    "    summary: 下書き",
    "    get:",
    "      operationId: getDraft",
    "      parameters:",
    "      - name: expand",
    "    put:",
    "      operationId: putDraft",
    "",
    "  /features:",
    "    trace:",
    "      operationId: traceFeatures",
    "components:",
    "  schemas:",
    "    get:",
    "      type: object",
  ].join("\n"));

  assert.deepEqual([...operations], ["GET /drafts/{draftId}", "PUT /drafts/{draftId}", "TRACE /features"]);
  assert.deepEqual(unreadable, []);
});

test("契約の paths に読み取れない形の行があれば、行番号つきで出す", () => {
  const { operations, unreadable } = parseContractOperations([
    "paths:",
    "  \"/quoted\":",
    "    get:",
    "      operationId: quoted",
    "  /features:",
    "    x-internal: true",
    "    get:",
    "      operationId: features",
  ].join("\n"));

  assert.deepEqual([...operations], ["GET /features"]);
  assert.deepEqual(unreadable, ["2 行目: \"/quoted\":", "6 行目: x-internal: true"]);
});

test("許容表は2つの表だけを持ち、各項目は操作の形・理由を持ち、重複しない", async () => {
  assert.deepEqual(parseAllowlist(await readAllowlistValue()).problems, []);
  assert.deepEqual(parseAllowlist([]).problems, [`${allowlistPath} は contractOnly と implementationOnly を持つオブジェクトにする`]);
  assert.deepEqual(parseAllowlist({
    contractOnly: [{ operation: "GET /a", reason: "未実装。" }, { operation: "fetch /b", reason: "未実装。" }],
    implementationOnly: [{ operation: "GET /a", reason: " " }],
    extra: [],
  }).problems, [
    `${allowlistPath} に知らないキー extra がある`,
    `${allowlistPath} の contractOnly に操作の書き方が違う項目がある: {"operation":"fetch /b","reason":"未実装。"}`,
    `${allowlistPath} の GET /a に理由がない`,
    `${allowlistPath} に GET /a が重複している`,
  ]);
  assert.deepEqual(parseAllowlist({ contractOnly: [] }).problems, [`${allowlistPath} の implementationOnly が配列でない`]);
});
