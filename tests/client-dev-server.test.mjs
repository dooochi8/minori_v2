import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { sleep } from "../scripts/sleep.mjs";

const clientRoot = fileURLToPath(new URL("../apps/client/", import.meta.url));
const loadVite = () => import(pathToFileURL(createRequire(path.join(clientRoot, "package.json")).resolve("vite")).href);

async function startApi(t) {
  const api = http.createServer((request, response) => response.writeHead(200, { connection: "keep-alive" }).end(request.url));
  t.after(() => api.close());
  await once(api.listen(0, "127.0.0.1"), "listening");
  return `http://127.0.0.1:${api.address().port}`;
}

async function startClient(t, apiOrigin) {
  const { createServer } = await loadVite();
  const cacheDir = await mkdtemp(path.join(tmpdir(), "client-dev-server-"));
  const client = await createServer({
    root: clientRoot,
    cacheDir,
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port: 0, strictPort: false, proxy: { "/api": apiOrigin } },
  });
  t.after(async () => {
    await client.close();
    await rm(cacheDir, { recursive: true, force: true });
  });
  await client.listen();
  return client.httpServer.address().port;
}

async function get(agent, port, url) {
  const request = http.get({ agent, host: "127.0.0.1", port, path: url });
  const [response] = await once(request, "response");
  const body = (await response.toArray()).join("");
  return { body, reusedSocket: request.reusedSocket };
}

function defaultIdleLimitMs() {
  const { keepAliveTimeout, keepAliveTimeoutBuffer } = http.createServer();
  return keepAliveTimeout + keepAliveTimeoutBuffer;
}

test("画面の開発サーバーは、Node の既定の時間より長く空いた接続も閉じず、次の API の要求に同じ接続で答える", async (t) => {
  const port = await startClient(t, await startApi(t));
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());

  assert.deepEqual(await get(agent, port, "/api/first"), { body: "/api/first", reusedSocket: false });
  await sleep(defaultIdleLimitMs() + 1_000);
  assert.deepEqual(await get(agent, port, "/api/second"), { body: "/api/second", reusedSocket: true });
});
