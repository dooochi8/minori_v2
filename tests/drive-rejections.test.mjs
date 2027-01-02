import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { scenarioOutcome } from "../scripts/drive-rejections.mjs";
import { repositoryRoot, runPaths } from "../scripts/verify-app.mjs";

const SCENARIOS = Object.freeze({
  "wait-times-out-first": `async ({ page }) => {
    const response = page.waitForResponse(() => false, { timeout: 10 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    throw new Error("click: Timeout");
    await response;
  }`,
  "closed-while-waiting": `async ({ page }) => {
    const response = page.waitForResponse(() => false);
    throw new Error("click: Timeout");
    await response;
  }`,
  "forgotten-wait": `async ({ page, step, expect }) => {
    page.waitForResponse(() => false, { timeout: 10 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(true, "");
    await step("ログイン");
  }`,
  passes: `async ({ step, expect }) => {
    expect(true, "");
    await step("ログイン");
  }`,
});

async function runSuite(t, scenarios) {
  const source = await mkdtemp(path.join(tmpdir(), "drive-rejections-"));
  const runId = `rejections-${process.pid}`;
  const { runDirectory, evidenceDirectory } = runPaths(runId);
  t.after(() => Promise.all([source, runDirectory].map((directory) => rm(directory, { recursive: true, force: true }))));
  await mkdir(runDirectory, { recursive: true });
  const files = [];
  for (const [name, body] of Object.entries(scenarios)) {
    const file = path.join(source, `${name}.mjs`);
    await writeFile(file, `export default ${body};\n`);
    files.push(file);
  }
  const child = spawnSync(process.execPath, [path.join(repositoryRoot, "tests/helpers/drive-rejections-child.mjs"), runId, ...files], {
    encoding: "utf8",
    env: { ...process.env, MINORI_PLAYWRIGHT_MODULE: path.join(repositoryRoot, "tests/helpers/fake-playwright.mjs") },
  });
  const outcome = JSON.parse(await readFile(path.join(runDirectory, "outcome.json"), "utf8").catch(() => assert.fail(`残りのシナリオの前にプロセスが止まった:\n${child.stderr}`)));
  const evidence = {};
  for (const directory of await readdir(evidenceDirectory)) {
    const result = JSON.parse(await readFile(path.join(evidenceDirectory, directory, "result.json"), "utf8"));
    (evidence[result.scenario] ??= []).push({ ...result, files: await readdir(path.join(evidenceDirectory, directory)) });
  }
  return { child, outcome, evidence };
}

test("どこも待っていない reject は、そのシナリオだけを失敗にし、残りのシナリオと撮り直しを続けて証跡を残す", async (t) => {
  const { child, outcome, evidence } = await runSuite(t, SCENARIOS);
  assert.equal(child.status, 1, child.stderr);
  const statuses = outcome.results.map(({ name, status }) => [path.basename(name, ".mjs"), status]);
  assert.deepEqual(statuses, [["wait-times-out-first", "failed"], ["closed-while-waiting", "failed"], ["forgotten-wait", "failed"], ["passes", "passed"]]);
  assert.deepEqual(outcome.retaken.map(({ status }) => status), ["failed", "failed", "failed"]);

  const causes = {
    "wait-times-out-first": [/^Error: click: Timeout/u, /1 件あった[^]+waitForResponse: Timeout 10ms exceeded/u],
    "closed-while-waiting": [/^Error: click: Timeout/u, /1 件あった[^]+has been closed/u],
    "forgotten-wait": [/^どこも待っていない失敗（unhandled rejection）が 1 件あった[^]+waitForResponse: Timeout 10ms exceeded/u],
  };
  for (const [name, patterns] of Object.entries(causes)) {
    assert.equal(evidence[name].length, 2, name);
    for (const { status, error, files } of evidence[name]) {
      assert.equal(status, "failed", name);
      for (const pattern of patterns) assert.match(error, pattern, name);
      assert.ok(files.includes("summary.md"), name);
    }
    const retake = evidence[name].find(({ retakeOf }) => retakeOf !== null);
    assert.deepEqual(["trace.zip", "video.webm"].filter((file) => retake.files.includes(file)), ["trace.zip", "video.webm"], name);
  }
  assert.deepEqual(evidence.passes.map(({ status, error }) => ({ status, error })), [{ status: "passed", error: null }]);
});

test("待つ前に失敗した応答待ちを、シナリオが後から await して落ちたら、同じ理由を2回書かない", () => {
  const late = new Error("waitForResponse: Timeout");
  const { status, error } = scenarioOutcome({ error: late }, [late]);
  assert.equal(status, "failed");
  assert.equal(error, late.stack);
});

test("シナリオが値のない理由で落ちても、成功にしない", () => {
  assert.deepEqual(scenarioOutcome({ error: undefined }, []), { status: "failed", error: "undefined" });
  assert.match(scenarioOutcome(null, [undefined]).error, /1 件あった[^]+undefined/u);
});
