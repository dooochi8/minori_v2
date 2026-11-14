import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { createApp } from "../../../apps/api/dist/index.js";
import { runLocalAiDispatchWorker } from "../../../apps/api/dist/domain/ai/dispatch-worker.js";
import { publishFeatures, parseMailInput, parseSeisakuInput, parseYourokuInput, MAIL_REPLY_FIXTURES, SEISAKU_FIXTURES, YOUROKU_FIXTURES } from "../../../packages/contracts/dist/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const stage = (name) => console.log(JSON.stringify({ fixtureStage: name, at: new Date().toISOString() }));
stage("module-loaded");
const requireApi = createRequire(path.join(root, "apps/api/package.json"));
const { Miniflare } = await import(pathToFileURL(requireApi.resolve("miniflare")));
export const password = "local-only-hirano378-password";
export const port = Number(process.env.HIRANO378_PORT ?? "6003");
assert.ok([6003, 6004, 6005].includes(port), "only the dedicated safe loopback ports are permitted");
export const origin = `http://127.0.0.1:${port}`;
export const gardenA = "audit378-garden-a";
export const gardenB = "audit378-garden-b";
export const audit = {
  instanceId: randomUUID(), startedAt: new Date().toISOString(), migrations: [], http: [],
  verificationDeliveries: 0, externalFetchAttempts: [], providerConfigured: false,
};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    audit.externalFetchAttempts.push({ origin: url.origin, pathname: url.pathname });
    throw new Error("non-loopback fetch is forbidden in the local fixture");
  }
  return originalFetch(input, init);
};
const name = `hirano378-${audit.instanceId}`;
const miniflare = new Miniflare({ workers: [{ config: {
  name, type: "worker", compatibilityDate: "2026-09-22",
  manifest: { mainModule: "index.js", modulesRoot: root, modules: {
    "index.js": { type: "esm", contents: "export default { fetch() { return new Response('local fixture binding') } }" },
  } },
  env: { DB: { type: "d1", name }, FILES: { type: "r2", name } },
} }] });
async function failStartup(error) {
  try { await miniflare.dispose(); }
  finally { globalThis.fetch = originalFetch; }
  throw error;
}
export const database = await miniflare.getD1Database("DB").catch(failStartup);
stage("d1-ready");
const bucket = await miniflare.getR2Bucket("FILES").catch(failStartup);
stage("r2-ready");
const migrationDirectory = path.join(root, "packages/db/drizzle");
try {
for (const file of (await readdir(migrationDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
  const contents = await readFile(path.join(migrationDirectory, file));
  for (const statement of contents.toString().split("--> statement-breakpoint")) {
    if (statement.trim()) await database.prepare(statement).run();
  }
  audit.migrations.push({ file, sha256: createHash("sha256").update(contents).digest("hex") });
}
} catch (error) { await failStartup(error); }
stage("migrations-applied");
const deliveries = [];
const mockEnabled = process.env.HIRANO378_TEXT_MOCK === "1";
const featureConfig = (parse) => ({ providerId: "local-text", modelId: "synthetic-text", userCreditUnit: "generation_credit", reservedUserCredits: 1, reservedProviderCostJpyMicros: 100, userCreditLimit: 1000, providerCostJpyMicrosLimit: 100000, validateInput: (input) => parse(input).kind === "accepted" });
const app = createApp({ sendVerificationEmail: async (delivery) => {
  deliveries.push(delivery);
  audit.verificationDeliveries += 1;
} }, mockEnabled ? {
  featureManifest: publishFeatures(["mail", "seisaku", "youroku"]),
  aiAcceptance: { features: { mail: featureConfig(parseMailInput), seisaku: featureConfig(parseSeisakuInput), youroku: featureConfig(parseYourokuInput) } },
} : {});
audit.mockEnabled = mockEnabled;
audit.mockCalls = 0;
const provider = { id: "local-text", modelId: "synthetic-text", capabilities: new Set(["text"]), async execute(request) {
  audit.mockCalls += 1;
  const draft = request.input.includes("製作レシピ") ? SEISAKU_FIXTURES[0].draft : request.input.includes("指導要録") ? YOUROKU_FIXTURES[0].draft : MAIL_REPLY_FIXTURES[0].draft;
  return { kind: "succeeded", delivery: "complete", output: JSON.stringify(draft), providerRequestId: `synthetic-${audit.mockCalls}` };
} };
let dispatching;
function dispatch() {
  if (dispatching) return dispatching;
  dispatching = runLocalAiDispatchWorker({ database, provider, now: () => new Date().toISOString(), maxCandidates: 10, leaseDurationMs: 120000, maxOutputTokens: 1024, consumedUserCredits: 1, resultRetentionExpiresAt: () => new Date(Date.now() + 86400000).toISOString(),
    providerCost: { providerId: "local-text", modelId: "synthetic-text", currency: "JPY", pricingVersion: "synthetic-not-real-cost", fxVersion: "synthetic-1", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1, usageLines: [{ unitType: "synthetic", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }], nativeCostMicros: 1, jpyCostMicros: 1 },
  }).finally(() => { dispatching = null; });
  return dispatching;
}
const bindings = {
  APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
  AUTH_SECRET: randomUUID() + randomUUID(), AUTH_TRUSTED_ORIGIN: origin,
  DB: database, FILES: bucket,
};
export async function call(url, { method, body, cookie, headers: extra = {} } = {}) {
  const headers = new Headers(extra);
  headers.set("origin", origin);
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return app.request(new Request(origin + url, {
    method: method ?? (body === undefined ? "GET" : "POST"), headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), undefined, bindings);
}
async function addUser(label, displayName) {
  stage(`register-${label}`);
  const email = `${label}-421@example.test`;
  assert.equal((await call("/api/auth/sign-up/email", { body: { name: displayName, email, password } })).status, 202);
  const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
  const response = await call("/api/auth/sign-in/email", { body: { email, password } });
  stage(`signed-in-${label}`);
  assert.equal(response.status, 200);
  const user = await database.prepare("SELECT id FROM user WHERE email=?").bind(email).first();
  return { id: user.id, email, name: displayName, cookie: response.headers.get("set-cookie").split(";")[0] };
}
export async function join(user, organizationId, organizationName, role) {
  const now = Date.now();
  const memberId = `${organizationId}-${user.id}`;
  await database.batch([
    database.prepare("INSERT OR IGNORE INTO organization (id,name,slug,created_at) VALUES (?,?,?,?)").bind(organizationId, organizationName, organizationId, now),
    database.prepare("INSERT OR IGNORE INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(organizationId, now, now),
    database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,?,?)").bind(memberId, organizationId, user.id, role, now),
    database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,'active',1,?,?)").bind(memberId, organizationId, user.id, now, now),
  ]);
}
export const owner = await addUser("owner", "入口確認 園長").catch(failStartup);
export const admin = await addUser("admin", "入口確認 管理者").catch(failStartup);
export const member = await addUser("member", "入口確認 職員").catch(failStartup);
export const outsider = await addUser("outsider", "入口確認 別人").catch(failStartup);
try {
await join(owner, gardenA, "あおば園A（合成）", "owner");
await join(owner, gardenB, "さくら園B（合成）", "owner");
await join(admin, gardenA, "あおば園A（合成）", "admin");
await join(member, gardenA, "あおば園A（合成）", "member");
} catch (error) { await failStartup(error); }
stage("synthetic-users-ready");

const buildDirectory = path.join(root, "apps/client/build/client");
export const server = createServer(async (request, response) => {
  try {
    if (request.headers.host !== `127.0.0.1:${port}`) { response.writeHead(403).end(); return; }
    const url = new URL(request.url, origin);
    if (process.env.HIRANO378_HOOK_PROBE === "1" && url.pathname.startsWith("/_garden-probe/")) {
      const directory = "/private/tmp/hirano378-choice-contract-20261019/probe-build";
      const relative = url.pathname.slice("/_garden-probe/".length) || "choice-probe.html";
      const file = path.resolve(directory, relative);
      if (!file.startsWith(directory + path.sep)) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" });
      response.end(await readFile(file));return;
    }
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 524_288) { response.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const result = await app.request(new Request(url, {
        method: request.method, headers: request.headers,
        ...(["GET", "HEAD"].includes(request.method) || size === 0 ? {} : { body: Buffer.concat(chunks) }),
      }), undefined, bindings);
      if (mockEnabled && result.status === 202 && /\/(ai-runs|regenerations)$/u.test(url.pathname)) void dispatch().catch((error) => { audit.dispatchError = String(error); });
      audit.http.push({ method: request.method, pathname: url.pathname, status: result.status });
      const headers = Object.fromEntries(result.headers);
      const cookies = result.headers.getSetCookie();
      if (cookies.length) headers["set-cookie"] = cookies;
      response.writeHead(result.status, headers);
      response.end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    const candidate = path.resolve(buildDirectory, `.${url.pathname}`);
    if (!candidate.startsWith(buildDirectory + path.sep) && candidate !== buildDirectory) { response.writeHead(404).end(); return; }
    const extension = path.extname(candidate);
    const file = extension ? candidate : path.join(buildDirectory, "index.html");
    const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
    if (extension && !Object.hasOwn(types, extension)) { response.writeHead(404).end(); return; }
    const contents = await readFile(file);
    response.writeHead(200, { "content-type": types[extension || ".html"], "cache-control": "no-store", "referrer-policy": "no-referrer" });
    response.end(contents);
  } catch (error) {
    audit.http.push({ method: request.method, error: String(error?.message ?? error) });
    if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain" });
    response.end("local fixture failed");
  }
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); }).catch(failStartup);
audit.listening = { host: "127.0.0.1", port, startedAt: new Date().toISOString() };
stage("loopback-listening");
export async function expireUser(user) {
  await database.prepare("DELETE FROM session WHERE user_id=?").bind(user.id).run();
}
export async function correlation() {
  return {
    instanceId: audit.instanceId,
    users: (await database.prepare("SELECT COUNT(*) AS count FROM user").first()).count,
    organizations: (await database.prepare("SELECT COUNT(*) AS count FROM organization").first()).count,
    members: (await database.prepare("SELECT COUNT(*) AS count FROM member").first()).count,
    sessions: (await database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    aiRuns: (await database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count,
    mockCalls: audit.mockCalls,
    userIdsSha256: createHash("sha256").update([owner.id, admin.id, member.id, outsider.id].join("|")).digest("hex"),
  };
}
let stopPromise;
export function stop() {
  return stopPromise ??= (async () => {
  try {
  if (dispatching) await dispatching;
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  } finally {
  try {
  await miniflare.dispose();
  audit.miniflareDisposed = true;
  } finally {
  globalThis.fetch = originalFetch;
  audit.stoppedAt = new Date().toISOString();
  audit.listeningAfterStop = server.listening;
  }
  }
  })();
}

