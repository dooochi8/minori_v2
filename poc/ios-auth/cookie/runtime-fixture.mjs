import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:https";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const apiRequire = createRequire(new URL("../../../apps/api/package.json", import.meta.url));
const { Miniflare } = apiRequire("miniflare");
const { createApp } = await import("../../../apps/api/dist/index.js");
export const origin = "https://127.0.0.1:5990";
export const otherOrigin = "https://127.0.0.1:5991";

const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>HIRANO-390 local Cookie runtime</title>
<style>body{font:22px system-ui;max-width:900px;margin:40px;background:#f3f6fa;color:#17324d}button,input{font:inherit;margin:8px;padding:8px}pre{white-space:pre-wrap;background:white;padding:20px}</style>
<h1>Cookie Session / 隔離local PoC</h1><p>実createApp + Better Auth + local D1。実機・本番の合格ではありません。</p>
<input id="email" aria-label="合成メール" autocomplete="off"><input id="password" aria-label="合成パスワード" type="password" autocomplete="off">
<div><button id="register">登録</button><button id="login">ログイン</button><button id="session">Session確認</button><button id="logout">ログアウト</button></div>
<pre id="status">未認証</pre><p id="stage">ブラウザCookie jarによる実送受信</p>
<script>
for (const [id,path] of Object.entries({register:'sign-up/email',login:'sign-in/email',session:'get-session',logout:'sign-out'})) {
 document.getElementById(id).onclick=async()=>{
  const account={email:document.getElementById('email').value,password:document.getElementById('password').value};
  document.getElementById('password').value='';
  const body=id==='register'?{...account,name:'合成Cookie試験'}:id==='login'?account:{};
  const result=await fetch('/api/auth/'+path,{method:id==='session'?'GET':'POST',credentials:'include',headers:{'content-type':'application/json'},...(id==='session'?{}:{body:JSON.stringify(body)})});
  const value=await result.json();
  document.getElementById('status').textContent=JSON.stringify({operation:id,status:result.status,state:value.status??value.error?.code??'応答受領'},null,2);
 };
}
</script></html>`;

export async function startFixture({ key, cert }) {
  const name = `hirano390-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({ workers: [{ config: {
    name, type: "worker", compatibilityDate: "2026-09-22",
    manifest: { mainModule: "index.js", modulesRoot: fileURLToPath(new URL("../../../", import.meta.url)), modules: {
      "index.js": { type: "esm", contents: "export default { fetch() { return new Response('local only') } }" },
    } },
    env: { DB: { type: "d1", name } },
  } }] });
  const servers = [];
  const requests = [];
  const deliveries = [];
  async function stop() {
    try {
      for (const server of servers) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    } finally {
      await miniflare.dispose();
    }
  }
  try {
    const database = await miniflare.getD1Database("DB");
    const migrations = new URL("../../../packages/db/drizzle/", import.meta.url);
    for (const file of (await readdir(migrations)).filter((entry) => entry.endsWith(".sql")).sort()) {
      for (const statement of (await readFile(new URL(file, migrations), "utf8")).split("--> statement-breakpoint")) {
        if (statement.trim()) await database.prepare(statement).run();
      }
    }
    const app = createApp({ sendVerificationEmail: async (delivery) => { deliveries.push(delivery); } });
    const bindings = {
      APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
      AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(), AUTH_TRUSTED_ORIGIN: origin, DB: database,
    };
    for (const host of [origin, otherOrigin]) {
      const server = createServer({ key, cert }, async (incoming, outgoing) => {
        try {
          assert.equal(incoming.headers.host, new URL(host).host);
          const url = new URL(incoming.url, host);
          if (!url.pathname.startsWith("/api/") || host === otherOrigin) {
            outgoing.writeHead(url.pathname === "/" ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
            outgoing.end(url.pathname === "/" ? html : "not found");
            return;
          }
          const chunks = [];
          let bytes = 0;
          for await (const chunk of incoming) {
            bytes += chunk.length;
            assert.ok(bytes <= 16_384);
            chunks.push(chunk);
          }
          const result = await app.request(new Request(url, {
            method: incoming.method, headers: incoming.headers,
            ...(["GET", "HEAD"].includes(incoming.method) ? {} : { body: Buffer.concat(chunks) }),
          }), undefined, bindings);
          requests.push({ method: incoming.method, path: url.pathname, origin: incoming.headers.origin ?? "<missing>", cookiePresent: Boolean(incoming.headers.cookie), fetchSite: incoming.headers["sec-fetch-site"] ?? null, status: result.status });
          const headers = Object.fromEntries(result.headers);
          const cookies = result.headers.getSetCookie();
          if (cookies.length) headers["set-cookie"] = cookies;
          outgoing.writeHead(result.status, headers);
          outgoing.end(Buffer.from(await result.arrayBuffer()));
        } catch {
          outgoing.writeHead(500, { "content-type": "text/plain" });
          outgoing.end("local fixture failed");
        }
      });
      servers.push(server);
      server.listen(Number(new URL(host).port), "127.0.0.1");
      await once(server, "listening");
    }
    return { database, deliveries, requests, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
