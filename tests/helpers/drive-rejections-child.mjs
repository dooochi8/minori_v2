import { mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import { retakeFailures } from "../../scripts/drive-recording.mjs";
import { runPaths, runScenario } from "../../scripts/verify-app.mjs";

delete process.env.NODE_V8_COVERAGE;
const [runId, ...scenarios] = process.argv.slice(2);
const paths = runPaths(runId);
await mkdir(paths.stateDirectory, { recursive: true });
await writeFile(path.join(paths.stateDirectory, ".dev.vars.development"), "VERIFY_APP_D1_TOKEN=test\n");

const d1 = http.createServer((request, response) => {
  request.resume();
  response.setHeader("content-type", "application/json");
  response.end("[]");
});
await new Promise((resolve) => d1.listen(0, "127.0.0.1", resolve));
await writeFile(paths.runFile, JSON.stringify({
  runId,
  git: { head: "test" },
  apiOrigin: `http://127.0.0.1:${d1.address().port}`,
  webOrigin: "http://localhost:1",
  stateDirectory: paths.stateDirectory,
  evidenceDirectory: paths.evidenceDirectory,
  seeded: [],
}));

const results = [];
for (const name of scenarios) results.push({ name, ...await runScenario(name, { "run-id": runId }) });
const retaken = await retakeFailures(results, {
  startedAt: Date.now(),
  retake: async ({ name, directory }) => (await runScenario(name, { "run-id": runId, record: true, retakeOf: path.basename(directory) })).status,
});
await writeFile(path.join(paths.runDirectory, "outcome.json"), JSON.stringify({ results, retaken }));
d1.close();
