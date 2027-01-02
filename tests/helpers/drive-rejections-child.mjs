import { mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import { exitWithoutAbandonedScenarios } from "../../scripts/drive-rejections.mjs";
import { runPaths, runScenarios } from "../../scripts/verify-app.mjs";

const REJECTION_GRACE_MS = 200;

function leaveBrowserCoverageToDriveJob() {
  delete process.env.NODE_V8_COVERAGE;
}

const [runId, ...scenarios] = process.argv.slice(2);
const paths = runPaths(runId);
leaveBrowserCoverageToDriveJob();
await mkdir(paths.stateDirectory, { recursive: true });
await writeFile(path.join(paths.stateDirectory, ".dev.vars.development"), "VERIFY_APP_D1_TOKEN=test\n");

const d1 = http.createServer((request, response) => {
  request.resume();
  response.setHeader("content-type", "application/json");
  response.end("[]");
});
await new Promise((resolve) => d1.listen(0, "127.0.0.1", resolve));
d1.unref();
await writeFile(paths.runFile, JSON.stringify({
  runId,
  git: { head: "test" },
  apiOrigin: `http://127.0.0.1:${d1.address().port}`,
  webOrigin: "http://localhost:1",
  stateDirectory: paths.stateDirectory,
  evidenceDirectory: paths.evidenceDirectory,
  seeded: [],
}));
await runScenarios(scenarios, { "run-id": runId, startedAt: Date.now(), rejectionGraceMs: REJECTION_GRACE_MS });
d1.close();
exitWithoutAbandonedScenarios();
