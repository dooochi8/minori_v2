import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { Miniflare } from "miniflare";
import { IMAGE_GENERATION_POLICY, IMAGE_GENERATION_PROVISIONAL_FX, imageGenerationReservationUsdMicros, parseNurieInput, parseIllustInput, publishFeatures } from "@minori/contracts";
import { createApp } from "../../dist/index.js";
import { runLocalAiDispatchWorker } from "../../dist/domain/ai/dispatch-worker.js";
import { createGeminiImageAdapter } from "../../dist/domain/ai/gemini-image-adapter.js";
import { randomEncryptionKey } from "./ai-keys-fixture.mjs";
import { insertOrganizationAiKey } from "./organization-ai-key.mjs";
import { ProviderApiKey } from "../../dist/domain/ai-keys/encryption.js";
import { syntheticPng, geminiImageResponse } from "../../../../tests/fixtures/gemini-image.mjs";
import { nextSourceAddress } from "./source-address.mjs";

const port = Number(process.argv.find((value) => value.startsWith("--port="))?.slice(7) ?? 5475);
assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535, "preview port must be 1024..65535");
const origin = `http://127.0.0.1:${port}`;
const password = "local-only-preview-password";
const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const buildDirectory = path.join(repositoryRoot, "apps/client/build/client");
const name = `hirano475-image-preview-${crypto.randomUUID()}`;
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
const reservedProviderCostJpyMicros = imageGenerationReservationUsdMicros() * IMAGE_GENERATION_PROVISIONAL_FX.jpyPerUsd;
const userCreditLimit = process.argv.includes("--two-image-limit") ? 2 : 100;
const featureConfig = (parse) => ({
  providerId: IMAGE_GENERATION_POLICY.providerId,
  modelId: IMAGE_GENERATION_POLICY.modelId,
  userCreditUnit: "image_credit", reservedUserCredits: 1,
  reservedProviderCostJpyMicros, userCreditLimit,
  providerCostJpyMicrosLimit: reservedProviderCostJpyMicros * 100,
  validateInput: (input) => parse(input).kind === "accepted",
});
const app = createApp({ sendVerificationEmail: async (delivery) => { verificationDeliveries.push(delivery); } }, {
  featureManifest: publishFeatures(["nurie", "illust"]),
  aiAcceptance: { features: { nurie: featureConfig(parseNurieInput), illust: featureConfig(parseIllustInput) } },
});
let providerCalls = 0;
const png = syntheticPng();
const provider = createGeminiImageAdapter({
  apiKey: new ProviderApiKey("local-synthetic-key"), modelId: IMAGE_GENERATION_POLICY.modelId, timeoutMs: 10_000,
  fetch: async (_url, init) => {
    providerCalls += 1;
    assert.equal(JSON.parse(init.body).generationConfig.maxOutputTokens, IMAGE_GENERATION_POLICY.maxOutputTokens);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const prompt = JSON.stringify(JSON.parse(init.body).contents);
    if (prompt.includes("fixture-refused")) return Response.json(geminiImageResponse([], "SAFETY"));
    if (prompt.includes("fixture-empty")) return Response.json(geminiImageResponse([], "NO_IMAGE"));
    if (prompt.includes("fixture-unknown")) return new Response("local unknown", { status: 503 });
    return Response.json({ ...geminiImageResponse([{ inlineData: { mimeType: "image/png", data: png } }]), responseId: `synthetic-image-${providerCalls}` });
  },
});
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
  return runLocalAiDispatchWorker({
    database, bucket, provider, now: () => new Date().toISOString(),
    maxCandidates: 10, leaseDurationMs: 120_000,
    maxOutputTokens: IMAGE_GENERATION_POLICY.maxOutputTokens, consumedUserCredits: 1,
    resultRetentionExpiresAt: () => new Date(Date.now() + 86_400_000).toISOString(),
    providerCost: {
      providerId: "gemini", modelId: IMAGE_GENERATION_POLICY.modelId, currency: "JPY",
      pricingVersion: "synthetic-fixture-not-real-usage", fxVersion: "synthetic-fx-1-to-1",
      fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
      usageLines: [{ unitType: "synthetic-image", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
      nativeCostMicros: 1, jpyCostMicros: 1,
    },
  }).then(async (report) => {
    const rows = await database.prepare("SELECT a.run_id, a.id AS artifact_id, f.id AS file_id, f.object_key, f.sha256, a.byte_length, q.consumed_user_credits FROM artifacts a JOIN private_files f ON f.id=a.file_id JOIN quota_reservations q ON q.run_id=a.run_id ORDER BY a.created_at").all();
    for (const row of rows.results) {
      const stored = await bucket.get(row.object_key);
      assert.ok(stored);
      const savedBytes = Buffer.from(await stored.arrayBuffer());
      const savedSha256 = createHash("sha256").update(savedBytes).digest("hex");
      assert.equal(savedSha256, row.sha256);
      assert.equal(savedBytes.length, row.byte_length);
      console.log(JSON.stringify({ evidence: "local-synthetic-saved-image", runId: row.run_id, artifactId: row.artifact_id, fileId: row.file_id, byteLength: row.byte_length, databaseSha256: row.sha256, savedR2Sha256: savedSha256, consumedImageCredits: row.consumed_user_credits }));
    }
    return report;
  });
}
const bindings = {
  APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
  AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(), AUTH_TRUSTED_ORIGIN: origin,
  DB: database, FILES: bucket, AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey(),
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
for (const organizationId of ["preview-garden", "empty-garden"]) {
  await insertOrganizationAiKey(database, bindings, { organizationId, apiKey: "local-synthetic-key" });
}

const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const server = createServer(async (request, response) => {
  try {
    if (request.headers.host !== `127.0.0.1:${port}`) { response.writeHead(403).end(); return; }
    const url = new URL(request.url, origin);
    if (url.pathname === "/_preview") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      response.end(`<!doctype html><html lang="ja"><title>画像ローカル検証</title><h1>使い捨て画像ローカル検証</h1><p>実メール・実Provider・課金なし。データは終了時に破棄。</p><p>owner@example.test / member@example.test</p><p>合成パスワード: ${escape(password)}</p><a href="/login">ログイン</a><p>失敗確認のテーマ: fixture-refused / fixture-empty / fixture-unknown</p>`);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) { size += chunk.length; if (size > 262_144) throw new Error("body too large"); chunks.push(chunk); }
      const abort = new AbortController();
      response.on("close", () => abort.abort());
      const result = await app.request(new Request(url, {
        method: request.method, headers: request.headers, signal: abort.signal,
        ...(["GET", "HEAD"].includes(request.method) || size === 0 ? {} : { body: Buffer.concat(chunks) }),
      }), undefined, bindings);
      if (result.status === 202 && (url.pathname.endsWith("/ai-runs") || url.pathname.endsWith("/regenerations"))) {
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
console.log(`Synthetic local image fixture ready: ${origin}/_preview`);
if (process.argv.includes("--check")) {
  try {
    const http = (pathname, { body, cookie = owner.cookie, headers = {} } = {}) => fetch(origin + pathname, {
      method: body ? "POST" : "GET", headers: { origin, cookie, ...(body ? { "content-type": "application/json" } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const input = { feature_id: "nurie", input: { theme: "合成の花", target_age: "3〜4歳" }, file_ids: [] };
    const endpoint = "/api/v1/organizations/preview-garden/ai-runs";
    const accept = () => http(endpoint, { body: input, headers: { "idempotency-key": "image-http-check-0001" } });
    const accepted = await accept();
    assert.equal(accepted.status, 202);
    const { run_id: runId } = await accepted.json();
    assert.equal((await (await accept()).json()).run_id, runId);
    await dispatch();
    const resultResponse = await http(`/api/v1/ai-runs/${runId}`);
    assert.equal(resultResponse.status, 200);
    const result = await resultResponse.json();
    assert.equal(result.status, "succeeded");
    assert.equal(result.result.kind, "image");
    assert.equal(result.result.width, 1024);
    assert.equal(result.settlement_status, "settled");
    const contentPath = `/api/v1/files/${result.result.file_id}/content`;
    const content = await http(contentPath + "?download=1");
    assert.equal(content.status, 200);
    assert.match(content.headers.get("content-type"), /image\/png/u);
    assert.match(content.headers.get("cache-control"), /no-store/u);
    assert.match(content.headers.get("content-disposition"), /attachment/u);
    assert.equal((await content.arrayBuffer()).byteLength, result.result.byte_length);
    assert.equal((await http(contentPath, { cookie: member.cookie })).status, 403);
    assert.equal(providerCalls, 1);
    const credit = await database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id=?").bind(runId).first();
    assert.equal(credit.consumed_user_credits, 1);
    const regeneration = () => http(`/api/v1/ai-runs/${runId}/regenerations`, {
      body: { input_override: { theme: "合成のくるま", target_age: "3〜4歳" } },
      headers: { "idempotency-key": "image-http-check-regen-0001" },
    });
    const regenerated = await regeneration();
    assert.equal(regenerated.status, 202);
    const regenerationReceipt = await regenerated.json();
    assert.notEqual(regenerationReceipt.run_id, runId);
    assert.equal(regenerationReceipt.parent_run_id, runId);
    assert.equal((await (await regeneration()).json()).run_id, regenerationReceipt.run_id);
    await dispatch();
    assert.equal((await http(contentPath)).status, 200);
    const child = await (await http(`/api/v1/ai-runs/${regenerationReceipt.run_id}`)).json();
    assert.equal(child.status, "succeeded");
    const states = [];
    for (const kind of ["refused", "empty", "unknown"]) {
      const response = await http(endpoint, { body: { ...input, input: { ...input.input, theme: `fixture-${kind}` } }, headers: { "idempotency-key": `image-http-check-${kind}-0001` } });
      assert.equal(response.status, 202);
      const receipt = await response.json();
      await dispatch();
      const saved = await (await http(`/api/v1/ai-runs/${receipt.run_id}`)).json();
      const reservation = await database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id=?").bind(receipt.run_id).first();
      assert.equal(saved.result, null);
      assert.equal(reservation.consumed_user_credits, 0);
      if (kind === "unknown") { assert.equal(saved.outcome, null); assert.equal(saved.settlement_status, "reconciliation_pending"); }
      else { assert.equal(saved.outcome.kind, kind); assert.equal(saved.status, "failed"); assert.equal(saved.settlement_status, "settled"); }
      states.push({ kind, status: saved.status, settlement: saved.settlement_status, consumedCredits: reservation.consumed_user_credits });
    }
    const ledger = await database.prepare("SELECT COUNT(*) AS entries, SUM(quantity) AS credits FROM usage_ledger WHERE kind='user_credit'").first();
    assert.equal(ledger.credits, 2);
    assert.equal(providerCalls, 5);
    assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM artifacts").first()).count, 2);
    console.log(JSON.stringify({ fixture: "HIRANO-475", http: true, syntheticProviderCalls: providerCalls, runId, status: result.status, settlement: result.settlement_status, imageBytes: result.result.byte_length, ownerDownload: 200, otherUser: 403, regenerationParent: runId, regeneratedRunId: regenerationReceipt.run_id, consumedImageCredits: ledger.credits, states }));
  } finally { await stop(); }
}
async function stop() { server.closeAllConnections(); server.close(); await miniflare.dispose(); }
process.once("SIGINT", () => { void stop().then(() => process.exit(0)); });
process.once("SIGTERM", () => { void stop().then(() => process.exit(0)); });
