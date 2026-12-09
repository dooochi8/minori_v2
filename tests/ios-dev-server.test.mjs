import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

const repositoryRoot = new URL("../", import.meta.url);

async function loadConfigModule() {
  return import("../apps/ios/dist/types/capacitor.config.js");
}

async function loadIosScripts() {
  const manifest = JSON.parse(await readFile(new URL("apps/ios/package.json", repositoryRoot), "utf8"));
  return manifest.scripts;
}

test("iOS shell bundles the local web build when no dev server is named", async () => {
  const { createConfig } = await loadConfigModule();

  for (const value of [undefined, ""]) {
    const config = createConfig(value);
    assert.equal(config.server, undefined);
    assert.equal(config.webDir, "../client/build/client");
  }
});

test("iOS shell loads the named loopback origin as its dev server", async () => {
  const { createConfig } = await loadConfigModule();

  assert.deepEqual(createConfig("http://localhost:15173").server, { url: "http://localhost:15173" });
  assert.deepEqual(createConfig("http://127.0.0.1:5173/").server, { url: "http://127.0.0.1:5173" });
  assert.deepEqual(createConfig("http://[::1]:5173").server, { url: "http://[::1]:5173" });
});

test("iOS dev server rejects anything but a loopback http origin", async () => {
  const { createConfig } = await loadConfigModule();

  for (const rejected of [
    "https://minori.example.com",
    "https://localhost:5173",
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
    assert.throws(() => createConfig(rejected), /MINORI_IOS_DEV_SERVER_URL/u, rejected);
  }
});

test("the default sync clears an exported dev server before cap sync", async () => {
  const scripts = await loadIosScripts();

  assert.match(scripts.sync, /MINORI_IOS_DEV_SERVER_URL= cap sync ios$/u);
});

test("the dev sync stops before building when no dev server is named", async () => {
  const scripts = await loadIosScripts();
  const result = spawnSync("sh", ["-c", scripts["sync:dev"]], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /MINORI_IOS_DEV_SERVER_URL/u);
  assert.doesNotMatch(result.stdout, /build:web/u);
});
