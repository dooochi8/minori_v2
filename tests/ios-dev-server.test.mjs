import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const repositoryRoot = new URL("../", import.meta.url);

async function loadConfigModule() {
  return import("../apps/ios/dist/types/capacitor.config.js");
}

test("iOS shell bundles the local web build when no dev server is named", async () => {
  const { resolveDevServer, default: config } = await loadConfigModule();

  assert.equal(resolveDevServer(undefined), undefined);
  assert.equal(resolveDevServer(""), undefined);
  if (process.env.MINORI_IOS_DEV_SERVER_URL === undefined) {
    assert.equal(config.server, undefined);
  }
  assert.equal(config.webDir, "../client/build/client");
});

test("iOS dev server accepts only a loopback http origin", async () => {
  const { resolveDevServer } = await loadConfigModule();

  assert.deepEqual(resolveDevServer("http://localhost:15173"), { url: "http://localhost:15173" });
  assert.deepEqual(resolveDevServer("http://127.0.0.1:5173/"), { url: "http://127.0.0.1:5173" });

  for (const rejected of [
    "https://minori.example.com",
    "http://minori.example.com:5173",
    "http://192.168.0.10:5173",
    "http://localhost.example.com:5173",
    "http://localhost:5173/app",
    "http://localhost:5173/?next=/",
    "http://localhost:5173/#top",
    "http://user:secret@localhost:5173",
    "capacitor://localhost",
    "file:///tmp/index.html",
    "localhost:5173",
  ]) {
    assert.throws(() => resolveDevServer(rejected), /MINORI_IOS_DEV_SERVER_URL/u, rejected);
  }
});

test("the dev sync script names the dev server and the default sync does not", async () => {
  const manifest = JSON.parse(await readFile(new URL("apps/ios/package.json", repositoryRoot), "utf8"));

  assert.doesNotMatch(manifest.scripts.sync, /MINORI_IOS_DEV_SERVER_URL/u);
  assert.match(manifest.scripts["sync:dev"], /\$\{MINORI_IOS_DEV_SERVER_URL:\?/u);
  assert.match(manifest.scripts["sync:dev"], /cap sync ios/u);
});
