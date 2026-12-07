import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const repositoryRoot = new URL("../", import.meta.url);
const contractPath = "docs/requirements/v0.7/04-api-contract.yaml";
const allowlistPath = "tests/api-contract-routes.allowlist.json";
const apiPrefix = "/api/v1";
const httpMethods = new Set(["get", "put", "post", "delete", "patch", "head", "options"]);

function contractOperations(contractText) {
  const operations = new Set();
  let inPaths = false;
  let currentPath = null;
  for (const line of contractText.split(/\r?\n/u)) {
    if (/^\S/u.test(line)) {
      inPaths = line.trimEnd() === "paths:";
      currentPath = null;
      continue;
    }
    if (!inPaths) continue;
    const pathMatch = /^ {2}(\/\S*):\s*$/u.exec(line);
    if (pathMatch) {
      currentPath = pathMatch[1];
      continue;
    }
    const methodMatch = /^ {4}([a-z]+):\s*$/u.exec(line);
    if (methodMatch && currentPath !== null && httpMethods.has(methodMatch[1])) {
      operations.add(`${methodMatch[1].toUpperCase()} ${currentPath}`);
    }
  }
  return operations;
}

function implementedOperations(routes) {
  const operations = new Set();
  for (const { method, path } of routes) {
    if (method === "ALL" || !path.startsWith(`${apiPrefix}/`)) continue;
    const contractStylePath = path.slice(apiPrefix.length).replace(/:([A-Za-z0-9_]+)/gu, "{$1}");
    operations.add(`${method} ${contractStylePath}`);
  }
  return operations;
}

function compareOperations({ contract, implemented, allowlist }) {
  const allowedContractOnly = new Set(allowlist.contractOnly.map((entry) => entry.operation));
  const allowedImplementationOnly = new Set(allowlist.implementationOnly.map((entry) => entry.operation));
  const contractOnly = [...contract].filter((operation) => !implemented.has(operation));
  const implementationOnly = [...implemented].filter((operation) => !contract.has(operation));
  return {
    unexpectedContractOnly: contractOnly.filter((operation) => !allowedContractOnly.has(operation)).sort(),
    unexpectedImplementationOnly: implementationOnly.filter((operation) => !allowedImplementationOnly.has(operation)).sort(),
    removableContractOnly: [...allowedContractOnly].filter((operation) => !contractOnly.includes(operation)).sort(),
    removableImplementationOnly: [...allowedImplementationOnly].filter((operation) => !implementationOnly.includes(operation)).sort(),
  };
}

function driftProblems(result) {
  return [
    ...result.unexpectedImplementationOnly.map((operation) =>
      `契約にないルート ${operation} が実装にある。${contractPath} に足すか、契約へ入れない理由を ${allowlistPath} の implementationOnly に書く`),
    ...result.unexpectedContractOnly.map((operation) =>
      `契約の操作 ${operation} が実装にない。実装するか、未実装の理由を ${allowlistPath} の contractOnly に書く`),
  ];
}

async function readContract() {
  return contractOperations(await readFile(new URL(contractPath, repositoryRoot), "utf8"));
}

async function readAllowlist() {
  return JSON.parse(await readFile(new URL(allowlistPath, repositoryRoot), "utf8"));
}

async function readImplementedRoutes(extendApp = () => {}) {
  const { createApp } = await import("../apps/api/dist/index.js");
  const app = createApp();
  extendApp(app);
  return app.routes;
}

test("いまの main の実装ルートと契約のずれは、許容表にあるものだけ", async (t) => {
  const [contract, allowlist, routes] = await Promise.all([readContract(), readAllowlist(), readImplementedRoutes()]);
  const result = compareOperations({ contract, implemented: implementedOperations(routes), allowlist });

  assert.deepEqual(driftProblems(result), []);
  const removable = [...result.removableContractOnly, ...result.removableImplementationOnly];
  if (removable.length > 0) {
    t.diagnostic(`${allowlistPath} から外せる項目: ${removable.join(", ")}`);
  }
});

test("契約を読み取れていて、/api/v1 の外と全メソッドの中間処理は比べない", async () => {
  const [contract, routes] = await Promise.all([readContract(), readImplementedRoutes()]);
  const implemented = implementedOperations(routes);

  assert.ok(contract.size >= 40, `契約の操作が ${contract.size} 件しか読めない`);
  assert.ok(contract.has("GET /features"));
  assert.ok(contract.has("PATCH /organizations/{organizationId}/members/{membershipId}/role"));
  assert.ok(implemented.has("PATCH /organizations/{organizationId}/members/{membershipId}/role"));
  assert.equal([...implemented].some((operation) => operation.includes("/api/auth") || operation.includes("/api/health")), false);
  assert.equal([...implemented].some((operation) => operation.startsWith("ALL ")), false);
});

test("契約にないルートを実装に1つ足すと失敗し、足し方を示す", async () => {
  const [contract, allowlist, routes] = await Promise.all([
    readContract(),
    readAllowlist(),
    readImplementedRoutes((app) => app.get(`${apiPrefix}/organizations/:organizationId/unlisted-report`, (context) => context.body(null, 204))),
  ]);
  const result = compareOperations({ contract, implemented: implementedOperations(routes), allowlist });

  assert.deepEqual(driftProblems(result), [
    `契約にないルート GET /organizations/{organizationId}/unlisted-report が実装にある。${contractPath} に足すか、契約へ入れない理由を ${allowlistPath} の implementationOnly に書く`,
  ]);
});

test("契約に未実装の操作が増えると失敗する", async () => {
  const [contract, allowlist, routes] = await Promise.all([readContract(), readAllowlist(), readImplementedRoutes()]);
  const result = compareOperations({
    contract: new Set([...contract, "POST /organizations/{organizationId}/reports"]),
    implemented: implementedOperations(routes),
    allowlist,
  });

  assert.deepEqual(result.unexpectedContractOnly, ["POST /organizations/{organizationId}/reports"]);
  assert.deepEqual(result.unexpectedImplementationOnly, []);
});

test("許容表の項目が実装された・契約に入ったときは失敗せず、外せる項目として出す", async () => {
  const [contract, allowlist, routes] = await Promise.all([
    readContract(),
    readAllowlist(),
    readImplementedRoutes((app) => app.post(`${apiPrefix}/ai-runs/:runId/cancel`, (context) => context.body(null, 204))),
  ]);
  const result = compareOperations({
    contract: new Set([...contract, "GET /organizations"]),
    implemented: implementedOperations(routes),
    allowlist,
  });

  assert.deepEqual(driftProblems(result), []);
  assert.deepEqual(result.removableContractOnly, ["POST /ai-runs/{runId}/cancel"]);
  assert.deepEqual(result.removableImplementationOnly, ["GET /organizations"]);
});

test("パスの引数名が契約と実装で違えば、ずれとして扱う", () => {
  const result = compareOperations({
    contract: new Set(["GET /drafts/{draftId}"]),
    implemented: implementedOperations([{ method: "GET", path: `${apiPrefix}/drafts/:id` }]),
    allowlist: { contractOnly: [], implementationOnly: [] },
  });

  assert.deepEqual(result.unexpectedContractOnly, ["GET /drafts/{draftId}"]);
  assert.deepEqual(result.unexpectedImplementationOnly, ["GET /drafts/{id}"]);
});

test("許容表の各項目は理由を持ち、重複せず、両方の表に同じ操作を載せない", async () => {
  const allowlist = await readAllowlist();
  const entries = [...allowlist.contractOnly, ...allowlist.implementationOnly];

  for (const entry of entries) {
    assert.match(entry.operation, /^(GET|PUT|POST|DELETE|PATCH|HEAD|OPTIONS) \/\S*$/u, `操作の書き方が違う: ${entry.operation}`);
    assert.equal(typeof entry.reason, "string");
    assert.ok(entry.reason.trim().length > 0, `${entry.operation} に理由がない`);
  }
  const operations = entries.map((entry) => entry.operation);
  assert.equal(new Set(operations).size, operations.length, "許容表に同じ操作が重複している");
});
