import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
    const config = createConfig({ devServerUrl: value, testflightServerUrl: value });
    assert.equal(config.server, undefined);
    assert.equal(config.webDir, "../client/build/client");
  }
});

test("iOS shell loads the named loopback origin as its dev server", async () => {
  const { createConfig } = await loadConfigModule();

  assert.deepEqual(createConfig({ devServerUrl: "http://localhost:15173" }).server, { url: "http://localhost:15173" });
  assert.deepEqual(createConfig({ devServerUrl: "http://127.0.0.1:5173/" }).server, { url: "http://127.0.0.1:5173" });
  assert.deepEqual(createConfig({ devServerUrl: "http://[::1]:5173" }).server, { url: "http://[::1]:5173" });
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
    assert.throws(() => createConfig({ devServerUrl: rejected }), /MINORI_IOS_DEV_SERVER_URL/u, rejected);
  }
});

test("each sync clears the other server variable before cap sync", async () => {
  const scripts = await loadIosScripts();

  assert.match(scripts.sync, /MINORI_IOS_DEV_SERVER_URL= MINORI_IOS_TESTFLIGHT_SERVER_URL= cap sync ios$/u);
  assert.match(scripts["sync:dev"], /MINORI_IOS_TESTFLIGHT_SERVER_URL= cap sync ios$/u);
  assert.match(scripts["sync:testflight"], /MINORI_IOS_DEV_SERVER_URL= cap sync ios$/u);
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

test("the TestFlight sync stops before building when no worker origin is named", async () => {
  const scripts = await loadIosScripts();
  const result = spawnSync("sh", ["-c", scripts["sync:testflight"]], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /MINORI_IOS_TESTFLIGHT_SERVER_URL/u);
  assert.doesNotMatch(result.stdout, /build:web/u);
});

const WORKER_ORIGIN = "https://minori-v2-dev.example.workers.dev";

function workerOrigin(...labels) {
  return `https://${labels.join(".")}.workers.dev`;
}

const REJECTED_WORKER_ORIGINS = [
  "http://minori-v2-dev.example.workers.dev",
  "https://minori-v2-dev.example.workers.dev:8443",
  "https://minori-v2-dev.example.workers.dev/app",
  "https://minori-v2-dev.example.workers.dev/?next=/",
  "https://user:secret@minori-v2-dev.example.workers.dev",
  "https://minori-v2-api.example.workers.dev",
  "https://evil-minori-v2-dev.example.workers.dev",
  "https://minori-v2-dev.example.workers.dev.evil.example",
  workerOrigin("minori-v2-dev"),
  workerOrigin("minori-v2-dev", "a", "example"),
  workerOrigin("minori-v2-dev", "-example"),
  "https://minori.example.com",
  "http://localhost:5173",
  "capacitor://localhost",
];

test("iOS TestFlight build loads the development worker origin", async () => {
  const { createConfig } = await loadConfigModule();

  assert.deepEqual(createConfig({ testflightServerUrl: WORKER_ORIGIN }).server, { url: WORKER_ORIGIN });
  assert.deepEqual(createConfig({ testflightServerUrl: `${WORKER_ORIGIN}/` }).server, { url: WORKER_ORIGIN });
});

test("iOS TestFlight server rejects anything but the development worker origin", async () => {
  const { createConfig } = await loadConfigModule();

  for (const rejected of REJECTED_WORKER_ORIGINS) {
    assert.throws(() => createConfig({ testflightServerUrl: rejected }), /MINORI_IOS_TESTFLIGHT_SERVER_URL/u, rejected);
  }
});

test("iOS shell refuses a dev server and a TestFlight server at once", async () => {
  const { createConfig } = await loadConfigModule();

  assert.throws(
    () => createConfig({ devServerUrl: "http://localhost:5173", testflightServerUrl: WORKER_ORIGIN }),
    /only one of/u,
  );
});

const BUILD_GUARD = fileURLToPath(new URL("apps/ios/scripts/check-build-server.py", repositoryRoot));
const BUNDLED = { appId: "jp.minori.app", appName: "minori", webDir: "../client/build/client" };
const ACCEPTED_WORKER_ORIGINS = [
  WORKER_ORIGIN,
  workerOrigin("minori-v2-dev", "e"),
  workerOrigin("minori-v2-dev", "my-account-1"),
];

const RELEASE_API_ORIGIN = "https://api.example.com";

async function runBuildGuard(configuration, nativeConfig, { apiOrigin = RELEASE_API_ORIGIN } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "minori-ios-build-"));
  const path = join(directory, "capacitor.config.json");
  if (nativeConfig !== undefined) await writeFile(path, `${JSON.stringify(nativeConfig, null, "\t")}\n`);
  const env = { ...process.env };
  delete env.MINORI_API_ORIGIN;
  if (apiOrigin !== null) env.MINORI_API_ORIGIN = apiOrigin;
  try {
    return spawnSync("python3", ["-I", BUILD_GUARD, configuration, path], { encoding: "utf8", env });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("Release builds only the bundled web", async () => {
  const { createConfig } = await loadConfigModule();

  assert.equal((await runBuildGuard("Release", createConfig({}))).status, 0);
  for (const nativeConfig of [
    createConfig({ testflightServerUrl: WORKER_ORIGIN }),
    createConfig({ devServerUrl: "http://localhost:15173" }),
    { ...BUNDLED, server: {} },
  ]) {
    const result = await runBuildGuard("Release", nativeConfig);
    assert.equal(result.status, 1, JSON.stringify(nativeConfig));
    assert.match(result.stderr, /contains server\. Run pnpm ios:sync before a Release build/u);
  }
});

test("Release needs the https API origin the Native HTTP Bridge calls", async () => {
  const { createConfig } = await loadConfigModule();

  for (const apiOrigin of ["https://api.example.com", "https://api.example.com/", "https://minori-v2.example.workers.dev"]) {
    assert.equal((await runBuildGuard("Release", createConfig({}), { apiOrigin })).status, 0, apiOrigin);
  }
  for (const apiOrigin of [null, "", "http://api.example.com", "https://api.example.com:8443", "https://API.example.com", "https://api.example.com/v1", "https://api.example.com?x=1", "https://user@api.example.com", "http://127.0.0.1:18787"]) {
    const result = await runBuildGuard("Release", createConfig({}), { apiOrigin });
    assert.equal(result.status, 1, String(apiOrigin));
    assert.match(result.stderr, /MINORI_API_ORIGIN must be the https:\/\/<host> origin/u);
  }
  for (const configuration of ["Debug", "TestFlightInternal"]) {
    const nativeConfig = configuration === "Debug" ? createConfig({}) : createConfig({ testflightServerUrl: WORKER_ORIGIN });
    assert.equal((await runBuildGuard(configuration, nativeConfig, { apiOrigin: null })).status, 0, configuration);
  }
});

test("TestFlightInternal accepts the development worker the TestFlight config accepts", async () => {
  const { createConfig } = await loadConfigModule();

  for (const url of ACCEPTED_WORKER_ORIGINS) {
    const nativeConfig = createConfig({ testflightServerUrl: url });
    assert.deepEqual(nativeConfig.server, { url });
    assert.equal((await runBuildGuard("TestFlightInternal", nativeConfig)).status, 0, url);
  }
});

test("TestFlightInternal rejects every server the TestFlight config rejects", async () => {
  for (const url of REJECTED_WORKER_ORIGINS) {
    const result = await runBuildGuard("TestFlightInternal", { ...BUNDLED, server: { url } });
    assert.equal(result.status, 1, url);
  }
});

test("TestFlightInternal rejects the bundled web and a worker server with extra settings", async () => {
  const { createConfig } = await loadConfigModule();

  for (const nativeConfig of [
    createConfig({}),
    { ...BUNDLED, server: { url: WORKER_ORIGIN, cleartext: true } },
    { ...BUNDLED, server: { allowNavigation: ["*"], url: WORKER_ORIGIN } },
    { ...BUNDLED, server: { hostname: "minori.example.com", iosScheme: "https" }, plugins: { Other: { url: WORKER_ORIGIN } } },
    { ...BUNDLED, server: WORKER_ORIGIN },
    [BUNDLED],
  ]) {
    const result = await runBuildGuard("TestFlightInternal", nativeConfig);
    assert.equal(result.status, 1, JSON.stringify(nativeConfig));
    assert.match(result.stderr, /^error: .*Run pnpm ios:sync:testflight/mu);
  }
});

test("Release and TestFlightInternal fail when the native config was never synced", async () => {
  for (const configuration of ["Release", "TestFlightInternal"]) {
    const result = await runBuildGuard(configuration, undefined);
    assert.equal(result.status, 1, configuration);
    assert.match(result.stderr, /is missing\./u);
  }
});

test("Debug builds load any synced server", async () => {
  const { createConfig } = await loadConfigModule();

  assert.equal((await runBuildGuard("Debug", createConfig({ devServerUrl: "http://localhost:15173" }))).status, 0);
  assert.equal((await runBuildGuard("Debug", undefined)).status, 0);
});

test("the App target checks the synced server with the build configuration", async () => {
  const project = await readFile(new URL("apps/ios/ios/App/App.xcodeproj/project.pbxproj", repositoryRoot), "utf8");
  const phase = project.match(/name = "Check server for configuration";[\s\S]*?shellScript = "([^\n]*)";/u)?.[1];

  assert.ok(phase?.includes("check-build-server.py"), phase);
  assert.ok(phase?.includes('\\"$CONFIGURATION\\"'), phase);
  assert.ok(phase?.includes("App/capacitor.config.json"), phase);
});
