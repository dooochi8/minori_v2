import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const repositoryRoot = new URL("../", import.meta.url);

test("Hono health endpoint follows the shared contract", async () => {
  const [{ app }, { isHealthResponse }] = await Promise.all([
    import("../apps/api/dist/index.js"),
    import("../packages/contracts/dist/index.js"),
  ]);

  const response = await app.request("http://localhost/api/health");
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/u);
  assert.equal(isHealthResponse(body), true);
});

test("React Router stays in Framework Mode SPA", async () => {
  const config = await readFile(
    new URL("apps/client/react-router.config.ts", repositoryRoot),
    "utf8",
  );

  assert.match(config, /ssr:\s*false/u);
});

test("Capacitor uses the React Router client build without a second UI", async () => {
  const config = await readFile(
    new URL("apps/ios/capacitor.config.ts", repositoryRoot),
    "utf8",
  );
  const iosManifest = JSON.parse(
    await readFile(new URL("apps/ios/package.json", repositoryRoot), "utf8"),
  );

  assert.match(config, /webDir:\s*["']\.\.\/client\/build\/client["']/u);
  assert.equal(iosManifest.dependencies["@minori/client"], undefined);
  assert.equal(iosManifest.dependencies.react, undefined);
});
