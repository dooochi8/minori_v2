// Local-only, disposable browser fixture. Never imported by a Worker entrypoint.
// Run after pnpm build: node apps/api/tests/helpers/wave9-preview.mjs
import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { Miniflare } from "miniflare";
import { publishFeatures } from "@minori/contracts";
import { createApp } from "../../dist/index.js";
import { createDurableAiRepository } from "../../dist/domain/ai/persistence.js";
import { nextSourceAddress } from "./source-address.mjs";

const origin = "http://127.0.0.1:5479";
const password = "local-only-preview-password";
const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const buildDirectory = path.join(repositoryRoot, "apps/client/build/client");
const name = `wave9-preview-${crypto.randomUUID()}`;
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
const invitations = [];
const aiConfig = { features: { mail: {
  providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
  reservedUserCredits: 2, reservedProviderCostJpyMicros: 10,
  userCreditLimit: 1_000, providerCostJpyMicrosLimit: 10_000,
  validateInput: (input) => typeof input.message === "string",
} } };
const app = createApp({ sendVerificationEmail: async (delivery) => { verificationDeliveries.push(delivery); } }, {
  invitations: { deliverInvitation: async (delivery) => { invitations.push(delivery); } },
  featureManifest: publishFeatures(["mail"]),
  aiAcceptance: aiConfig,
});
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
await addUser("recipient@example.test", "招待確認用");
await join(owner, "preview-garden", "あおば保育園（テスト）", "owner");
await join(member, "preview-garden", "あおば保育園（テスト）", "member");
await join(owner, "empty-garden", "さくら保育園（テスト）", "owner");
const repository = createDurableAiRepository(database);
async function seedRun(label, { complete = true, expired = false } = {}) {
  const accepted = await call("/api/v1/organizations/preview-garden/ai-runs", {
    cookie: owner.cookie, body: { feature_id: "mail", input: { message: "合成入力" } },
    headers: { "idempotency-key": `preview-run-${label}-0001` },
  });
  assert.equal(accepted.status, 202);
  const { run_id: runId } = await accepted.json();
  if (!complete) return runId;
  const dispatchKey = `${runId}:attempt:1`;
  const now = new Date().toISOString();
  const claim = await repository.claimDispatch({ dispatchKey, now, leaseDurationMs: 120_000 });
  const attempt = await database.prepare("SELECT id FROM ai_attempts WHERE run_id=?").bind(runId).first();
  const requestId = `synthetic-preview-${label}`;
  assert.equal(await repository.finalizeDispatch({
    dispatchKey, claimToken: claim.claimToken, now, outcome: { kind: "completed", code: null }, providerRequestId: requestId,
    result: { reference: `result-${runId}`, content: "保護者の皆さまへ\n\n本日もご協力いただきありがとうございます。明日の持ち物をご確認ください。\n\n※これは画面確認用の合成データです。", retentionExpiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    usageEvent: { type: "settle", organizationId: "preview-garden", userId: owner.id, featureId: "mail", runId,
      attemptId: attempt.id, providerRequestId: requestId, sourceEventKey: `preview-settle:${runId}`,
      occurredAt: now, consumedUserCredits: 1, providerUsage: { status: "known", cost: {
        providerId: "synthetic-provider", modelId: "synthetic-model", currency: "JPY",
        pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
        usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
        nativeCostMicros: 1, jpyCostMicros: 1,
      } } },
  }), true);
  if (expired) {
    await database.prepare("UPDATE ai_run_results SET created_at=?, retention_expires_at=? WHERE run_id=?")
      .bind(new Date(Date.now() - 86_400_000).toISOString(), new Date(Date.now() - 1).toISOString(), runId).run();
  }
  return runId;
}
await seedRun("success");
await seedRun("expired", { expired: true });
await seedRun("queued", { complete: false });
await call("/api/v1/organizations/preview-garden/invitations", {
  cookie: owner.cookie, body: { email: "recipient@example.test", role: "member" },
  headers: { "idempotency-key": "preview-invitation-seed-001" },
});

if (process.argv.includes("--check")) {
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM user").first()).count, 3);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM organization").first()).count, 2);
  assert.equal(invitations.length, 1);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 3);
  await miniflare.dispose();
  console.log("Disposable fixture verified: 3 users, 2 gardens, 3 Runs, 1 invitation.");
  process.exit(0);
}

const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const server = createServer(async (request, response) => {
  try {
    if (request.headers.host !== "127.0.0.1:5479") { response.writeHead(403).end(); return; }
    const url = new URL(request.url, origin);
    if (url.pathname === "/_preview") {
      const links = invitations.map((invitation) => `<li><a href="/invitation/${encodeURIComponent(invitation.invitationId)}#token=${encodeURIComponent(invitation.token)}">${escape(invitation.email ?? invitation.to)} の合成招待を開く</a></li>`).join("");
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      response.end(`<!doctype html><html lang="ja"><title>ローカル検証</title><h1>使い捨てローカル検証</h1><p>実メール・実Provider・課金なし。データは終了時に破棄。</p><p>owner@example.test / member@example.test / recipient@example.test</p><p>全アカウントの合成パスワード: ${password}</p><a href="/login">ログイン</a><ul>${links}</ul></html>`);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) { size += chunk.length; if (size > 16_384) throw new Error("body too large"); chunks.push(chunk); }
      const abort = new AbortController();
      response.on("close", () => abort.abort());
      const result = await app.request(new Request(url, {
        method: request.method, headers: request.headers, signal: abort.signal,
        ...(["GET", "HEAD"].includes(request.method) || size === 0 ? {} : { body: Buffer.concat(chunks) }),
      }), undefined, bindings);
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
server.listen(5479, "127.0.0.1", () => console.log("Disposable preview ready: http://127.0.0.1:5479/_preview"));
async function stop() { server.closeAllConnections(); server.close(); await miniflare.dispose(); process.exit(0); }
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
