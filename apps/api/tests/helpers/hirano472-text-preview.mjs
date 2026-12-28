import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { execFileSync } from "node:child_process";

import { Miniflare } from "miniflare";
import { MAIL_REPLY_FIXTURES, SEISAKU_FIXTURES, YOUROKU_FIXTURES, parseMailInput, parseSeisakuInput, parseYourokuInput, mailInputToWire, seisakuInputToWire, yourokuInputToWire, publishFeatures } from "@minori/contracts";
import { createApp } from "../../dist/index.js";
import { runLocalAiDispatchWorker } from "../../dist/domain/ai/dispatch-worker.js";
import { nextSourceAddress } from "./source-address.mjs";
const port = Number(process.argv.find((value) => value.startsWith("--port="))?.slice(7) ?? 5472);
assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535, "preview port must be 1024..65535");
const quotaLimitArgument = process.argv.find((value) => value.startsWith("--quota-limit="))?.slice(14) ?? "1000";
assert.match(quotaLimitArgument, /^\d+$/u, "preview quota limit must be an integer 0..1000");
const quotaLimit = Number(quotaLimitArgument);
assert.ok(Number.isSafeInteger(quotaLimit) && quotaLimit >= 0 && quotaLimit <= 1000, "preview quota limit must be an integer 0..1000");
const origin = `http://127.0.0.1:${port}`;
const password = "local-only-preview-password";
const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const buildDirectory = path.join(repositoryRoot, process.argv.includes("--common-ui") ? "apps/client/build/text-fixture" : "apps/client/build/client");
const sourceVersion = { head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { cwd: repositoryRoot, encoding: "utf8" }).trim() !== "", node: process.version, quotaLimit };
console.log(JSON.stringify({ sourceVersion }));
const name = `hirano472-text-preview-${crypto.randomUUID()}`;
const miniflare = new Miniflare({ workers: [{ config: {
  name, type: "worker", compatibilityDate: "2026-09-22",
  manifest: { mainModule: "index.js", modulesRoot: process.cwd(), modules: {
    "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" },
  } },
  env: { DB: { type: "d1", name }, FILES: { type: "r2", name } },
} }] });
const database = await miniflare.getD1Database("DB");
const bucket = await miniflare.getR2Bucket("FILES");
const migrations = new URL("../../../../packages/db/drizzle/", import.meta.url);
for (const file of (await readdir(migrations)).filter((entry) => entry.endsWith(".sql")).sort()) {
  for (const statement of (await readFile(new URL(file, migrations), "utf8")).split("--> statement-breakpoint")) {
    if (statement.trim()) await database.prepare(statement).run();
  }
}
const verificationDeliveries = [];
const featureConfig = (parse) => ({ providerId: "local-text", modelId: "synthetic-text", userCreditUnit: "generation_credit", reservedUserCredits: 1, reservedProviderCostJpyMicros: 100, userCreditLimit: quotaLimit, providerCostJpyMicrosLimit: 100000, validateInput: (input) => parse(input).kind === "accepted" });
const app = createApp({ sendVerificationEmail: async (delivery) => { verificationDeliveries.push(delivery); } }, {
  featureManifest: publishFeatures(["mail", "seisaku", "youroku"]),
  aiAcceptance: { features: { mail: featureConfig(parseMailInput), seisaku: featureConfig(parseSeisakuInput), youroku: featureConfig(parseYourokuInput) } },
});
let providerCalls = 0;
const provider = { id: "local-text", modelId: "synthetic-text", capabilities: new Set(["text"]),
  async execute(request, signal) {
    providerCalls += 1;
    assert.ok(request.input.includes("BEGIN"), "feature prompt is used");
    assert.equal(signal instanceof AbortSignal, true);
    if (request.input.includes("fixture-refused")) return { kind: "refused", refusalCode: "policy_refusal", providerRequestId: `text-${providerCalls}` };
    if (request.input.includes("fixture-empty")) return { kind: "repairable_failure", reason: "empty_output", providerRequestId: `text-${providerCalls}` };
    if (request.input.includes("fixture-unknown")) return { kind: "acceptance_unknown", errorCode: "provider_timeout", providerRequestId: `text-${providerCalls}` };
    if (request.input.includes("fixture-failed")) return { kind: "permanent_failure", errorCode: "forbidden", providerRequestId: `text-${providerCalls}` };
    const draft = request.input.includes("製作レシピ") ? SEISAKU_FIXTURES[0].draft : request.input.includes("指導要録") ? YOUROKU_FIXTURES[0].draft : MAIL_REPLY_FIXTURES[0].draft;
    const output = request.input.includes("fixture-max") ? Object.fromEntries(Object.keys(draft).map((field) => [field, "\u0001".repeat(4096)])) : draft;
    return { kind: "succeeded", delivery: "complete", output: JSON.stringify(Object.fromEntries(Object.entries(output).reverse())), providerRequestId: `text-${providerCalls}` };
  }
};
let dispatching = null;
let dispatchRequested = false;
function dispatch() {
  dispatchRequested = true;
  if (dispatching) return dispatching;
  dispatching = (async () => {
    try {
      let report;
      do {
        dispatchRequested = false;
        report = await dispatchBatch();
      } while (dispatchRequested || report.candidates === 10);
      return report;
    } finally {
      dispatching = null;
    }
  })();
  return dispatching;
}
function dispatchBatch() {
  return runLocalAiDispatchWorker({ database, provider, now: () => new Date().toISOString(), maxCandidates: 10, leaseDurationMs: 120000, maxOutputTokens: 1024, consumedUserCredits: 1, resultRetentionExpiresAt: () => new Date(Date.now() + 86400000).toISOString(),
    providerCost: { providerId: "local-text", modelId: "synthetic-text", currency: "JPY", pricingVersion: "synthetic-not-real-cost", fxVersion: "synthetic-1", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1, usageLines: [{ unitType: "synthetic", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }], nativeCostMicros: 1, jpyCostMicros: 1 }
  });
}
const bindings = {
  APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
  AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(), AUTH_TRUSTED_ORIGIN: origin,
  DB: database, FILES: bucket,
};
async function call(url, { method, body, cookie, headers: extra = {} } = {}) {
  const headers = new Headers(extra);
  headers.set("origin", origin);
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return app.request(new Request(origin + url, {
    method: method ?? (body === undefined ? "GET" : "POST"), headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), undefined, bindings);
}
async function addUser(email, displayName) {
  const registered = await call("/api/auth/sign-up/email", { body: { name: displayName, email, password, consents } });
  assert.equal(registered.status, 202);
  const token = new URL(verificationDeliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
  const response = await call("/api/auth/sign-in/email", { body: { email, password }, headers: { "cf-connecting-ip": nextSourceAddress() } });
  assert.equal(response.status, 200);
  const user = await database.prepare("SELECT id FROM user WHERE email=?").bind(email).first();
  return { ...user, cookie: response.headers.get("set-cookie").split(";")[0] };
}
async function join(user, organizationId, organizationName, role) {
  const now = Date.now();
  const memberId = `${organizationId}-${user.id}`;
  await database.batch([
    database.prepare("INSERT OR IGNORE INTO organization (id,name,slug,created_at) VALUES (?,?,?,?)").bind(organizationId, organizationName, organizationId, now),
    database.prepare("INSERT OR IGNORE INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(organizationId, now, now),
    database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,?,?)").bind(memberId, organizationId, user.id, role, now),
    database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,'active',1,?,?)").bind(memberId, organizationId, user.id, now, now),
  ]);
}
const owner = await addUser("owner@example.test", "プレビュー園長");
const member = await addUser("member@example.test", "プレビュー職員🌱");
await join(owner, "preview-garden", "あおば保育園（テスト）", "owner");
await join(member, "preview-garden", "あおば保育園（テスト）", "member");
await join(owner, "empty-garden", "さくら保育園（テスト）", "owner");

const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
let failNextSessionRead = false;
const server = createServer(async (request, response) => {
  try {
    if (request.headers.host !== `127.0.0.1:${port}`) { response.writeHead(403).end(); return; }
    const url = new URL(request.url, origin);
    if (url.pathname === "/_preview") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      response.end(`<!doctype html><html lang="ja"><title>テキストローカル検証</title><h1>使い捨てテキストローカル検証</h1><p>実メール・実Provider・課金なし。データは終了時に破棄。</p><p>owner@example.test / member@example.test</p><p>合成パスワード: ${escape(password)}</p><a href="/login">ログイン</a><p>失敗確認のテーマ: fixture-refused / fixture-empty / fixture-unknown</p>`);
      return;
    }
    if (failNextSessionRead && url.pathname === "/api/auth/get-session") { failNextSessionRead = false; response.writeHead(503).end(); return; }
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) { size += chunk.length; if (size > 524_288) throw new Error("body too large"); chunks.push(chunk); }
      const abort = new AbortController();
      response.on("close", () => abort.abort());
      const result = await app.request(new Request(url, {
        method: request.method, headers: request.headers, signal: abort.signal,
        ...(["GET", "HEAD"].includes(request.method) || size === 0 ? {} : { body: Buffer.concat(chunks) }),
      }), undefined, bindings);
      if (result.status === 202 && (url.pathname.endsWith("/ai-runs") || url.pathname.endsWith("/regenerations"))) {
        if (Buffer.concat(chunks).toString("utf8").includes("fixture-after-auth-failure")) failNextSessionRead = true;
        void dispatch().catch(() => console.error("Synthetic local dispatch failed; inspect persisted Run."));
      }
      const headers = Object.fromEntries(result.headers);
      const cookies = result.headers.getSetCookie();
      if (cookies.length) headers["set-cookie"] = cookies;
      response.writeHead(result.status, headers);
      if (result.body) {
        const reader = result.body.getReader();
        response.on("close", () => { void reader.cancel().catch(() => undefined); });
        while (!response.destroyed) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!response.write(value)) await Promise.race([once(response, "drain"), once(response, "close")]);
        }
      }
      response.end();
      return;
    }
    const candidate = path.resolve(buildDirectory, `.${url.pathname}`);
    if (!candidate.startsWith(buildDirectory + path.sep) && candidate !== buildDirectory) { response.writeHead(404).end(); return; }
    const extension = path.extname(candidate);
    const file = extension ? candidate : path.join(buildDirectory, "index.html");
    const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
    if (extension && !Object.hasOwn(types, extension)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "content-type": types[extension || ".html"], "cache-control": "no-store", "referrer-policy": "no-referrer" });
    response.end(await readFile(file));
  } catch {
    if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain" });
    response.end("local preview failed");
  }
});
server.listen(port, "127.0.0.1");
await once(server, "listening");
console.log(`Synthetic local text fixture ready: ${origin}/_preview`);
let stopping;
if (process.argv.includes("--check")) {
  try {
    const http = (pathname, { body, cookie = owner.cookie, headers = {}, method } = {}) => fetch(origin + pathname, { method: method ?? (body ? "POST" : "GET"), headers: { origin, cookie, "x-minori-organization-id": "preview-garden", ...(body ? { "content-type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const results = [];
    for (const [featureId, fixture, wire] of [["mail", MAIL_REPLY_FIXTURES[0], mailInputToWire], ["seisaku", SEISAKU_FIXTURES[0], seisakuInputToWire], ["youroku", YOUROKU_FIXTURES[0], yourokuInputToWire]]) {
      const body = { feature_id: featureId, input: wire(fixture.input), file_ids: [] };
      const submit = () => http("/api/v1/organizations/preview-garden/ai-runs", { body, headers: { "idempotency-key": `text-http-${featureId}-0001` } });
      const accepted = await submit(); assert.equal(accepted.status, 202, await accepted.clone().text());
      const { run_id: runId } = await accepted.json();
      assert.equal((await (await submit()).json()).run_id, runId);
      await dispatch();
      const response = await http(`/api/v1/ai-runs/${runId}`); assert.equal(response.status, 200);
      const run = await response.json(); assert.equal(run.status, "succeeded", JSON.stringify(run)); assert.equal(run.settlement_status, "settled");
      assert.deepEqual(JSON.parse(run.result.content), fixture.draft);
      assert.equal((await http(`/api/v1/ai-runs/${runId}`, { cookie: member.cookie })).status, 403);
      const raw = await database.prepare("SELECT content FROM ai_run_results WHERE run_id=?").bind(runId).first();
      assert.equal(raw.content, run.result.content);
      const usage = await database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id=?").bind(runId).first(); assert.equal(usage.consumed_user_credits, 1);
      const mutate = async (pathname, method, value, suffix) => {
        const response = await http(pathname, { method, ...(value === undefined ? {} : { body: value }), headers: { "idempotency-key": `text-${featureId}-${suffix}-0001` } });
        assert.ok(response.ok, `${response.status}: ${await response.clone().text()}`);
        return response.json();
      };
      const initialSeed = JSON.stringify(Object.fromEntries(Object.keys(fixture.draft).map((field, index) => [field, index === 0 ? "" : ` 生成前からの編集 ${field}\n\n末尾  `])));
      let draft = await mutate(`/api/v1/artifacts/${run.result.reference}/drafts`, "POST", { initial_text: initialSeed }, "create");
      assert.equal(draft.text, initialSeed);
      assert.equal(draft.revision, 1);
      const draftPath = `/api/v1/drafts/${draft.id}`;
      const edited = Object.fromEntries(Object.keys(fixture.draft).map((field, index) => [field, index === 0 ? "" : ` 手で編集 ${field}\n\n末尾の空白  `]));
      const text = JSON.stringify(edited);
      draft = await mutate(draftPath, "PUT", { expected_revision: draft.revision, text }, "autosave");
      assert.equal((await (await http(`${draftPath}/versions`)).json()).items.length, 0);
      draft = await mutate(draftPath, "PUT", { expected_revision: draft.revision, text, create_version: true }, "version");
      assert.equal((await (await http(`${draftPath}/versions`)).json()).items.length, 1);
      assert.equal((await http(draftPath, { cookie: member.cookie })).status, 404);
      const saved = await (await http(draftPath)).json(); assert.equal(saved.text, text);
      const snapshot = await mutate(`/api/v1/artifacts/${run.result.reference}/shares`, "POST", { draft_id: draft.id, draft_revision: draft.revision, visibility: "organization" }, "share");
      assert.equal(snapshot.content, text);
      const sharePath = `/api/v1/shared-artifacts/${snapshot.id}`;
      assert.equal((await (await http(sharePath, { cookie: member.cookie })).json()).content, text);
      const stale = await http(draftPath, { method: "PUT", body: { expected_revision: 1, text }, headers: { "idempotency-key": `text-${featureId}-conflict-0001` } }); assert.equal(stale.status, 409);
      draft = await mutate(draftPath, "PUT", { expected_revision: draft.revision, text: run.result.content }, "secondedit");
      assert.equal((await (await http(sharePath)).json()).content, text);
      draft = await mutate(`${draftPath}/versions/1/restore`, "POST", { expected_revision: draft.revision }, "restore");
      assert.equal(draft.text, text);
      assert.equal((await (await http(`${draftPath}/versions`)).json()).items.length, 1);
      const after = await database.prepare("SELECT content FROM ai_run_results WHERE run_id=?").bind(runId).first(); assert.equal(after.content, raw.content);
      const quotaAfter = await database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id=?").bind(runId).first(); assert.equal(quotaAfter.consumed_user_credits, 1);
      const reopened = await mutate(`/api/v1/artifacts/${run.result.reference}/drafts`, "POST", { initial_text: initialSeed }, "reload-with-old-seed");
      assert.equal(reopened.text, draft.text);
      console.log(JSON.stringify({ featureId, initialSeed, draftId: draft.id, revision: draft.revision, version: 1, snapshotId: snapshot.id, savedText: draft.text, snapshotText: snapshot.content, originalUnchanged: true, credits: quotaAfter.consumed_user_credits }));
      await mutate(sharePath, "DELETE", {}, "revoke"); assert.equal((await http(sharePath)).status, 404);
      results.push({ featureId, runId, reference: run.result.reference, text: run.result.content, status: run.status, settlement: run.settlement_status, credits: usage.consumed_user_credits });
    }
    assert.equal(providerCalls, 3);
    const states = [];
    for (const kind of ["refused", "empty", "unknown", "failed", "max"]) {
      const input = { ...mailInputToWire(MAIL_REPLY_FIXTURES[0].input), reply_points: `fixture-${kind}` };
      const accepted = await http("/api/v1/organizations/preview-garden/ai-runs", { body: { feature_id: "mail", input }, headers: { "idempotency-key": `text-http-${kind}-0001` } });
      assert.equal(accepted.status, 202);
      const { run_id: runId } = await accepted.json(); await dispatch();
      const response = await http(`/api/v1/ai-runs/${runId}`); assert.equal(response.status, 200);
      const run = await response.json();
      const usage = await database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id=?").bind(runId).first();
      if (kind === "max") { assert.equal(run.status, "succeeded"); assert.equal(JSON.parse(run.result.content).body.length, 4096); assert.equal(usage.consumed_user_credits, 1); }
      else if (kind === "unknown") { assert.equal(run.outcome, null); assert.equal(run.settlement_status, "reconciliation_pending"); assert.equal(run.result, null); assert.equal(usage.consumed_user_credits, 0); }
      else { assert.equal(run.status, "failed"); assert.equal(run.outcome.kind, kind); assert.equal(run.result, null); assert.equal(usage.consumed_user_credits, 0); }
      states.push({ kind, runId, status: run.status, outcome: run.outcome, settlement: run.settlement_status, credits: usage.consumed_user_credits });
    }
    console.log(JSON.stringify({ states, providerCalls }));
    console.log(JSON.stringify({ fixture: "HIRANO-472", http: true, localD1: true, providerCalls, results }));
  } finally { await stop(); }
}
async function dumpEvidence() {
  if (dispatching) await dispatching;
  const values = {};
  for (const table of ["ai_runs", "ai_run_results", "drafts", "artifact_versions", "shared_artifacts", "quota_reservations", "quota_balances", "usage_event_receipts", "usage_ledger", "usage_ledger_quantities"]) values[table] = (await database.prepare(`SELECT * FROM ${table}`).all()).results;
  await new Promise((resolve, reject) => process.stdout.write(JSON.stringify({ browserD1Evidence: { sourceVersion, providerCalls, quotaLimit, values } }) + "\n", (error) => error ? reject(error) : resolve()));
}
async function stop() {
  if (stopping) return stopping;
  stopping = (async () => {
    server.closeAllConnections(); server.close();
    if (dispatching) await dispatching;
    if (process.argv.includes("--common-ui") || process.argv.includes("--dump-evidence") || process.argv.includes("--control-stdin")) {
      await dumpEvidence();
    }
    await miniflare.dispose();
  })();
  return stopping;
}
process.once("SIGINT", () => { void stop().then(() => process.exit(0)); });
process.once("SIGTERM", () => { void stop().then(() => process.exit(0)); });

// Miniflareを含む同一processのsignal終了とは別に、証拠採取とdisposeをawaitするローカルstdin制御。
if (process.argv.includes("--control-stdin")) {
  const input = createInterface({ input: process.stdin });
  let control = Promise.resolve();
  input.on("line", (line) => {
    const command = line.trim();
    if (command !== "stop" && command !== "evidence") return;
    if (command === "stop") input.close();
    control = control.then(async () => {
      if (command === "evidence") {
        if (!stopping) await dumpEvidence();
        return;
      }
      await stop();
      await new Promise((resolve, reject) => process.stdout.write(JSON.stringify({ fixtureStopped: true, disposed: true, sourceVersion }) + "\n", (error) => error ? reject(error) : resolve()));
      process.exit(0);
    }).catch(() => { console.error("Local fixture evidence/shutdown failed; evidence/dispose is not confirmed."); process.exit(1); });
  });
  console.log("Local control ready: type evidence for a read-only D1 dump, or stop to dump evidence, dispose, and exit 0.");
}
