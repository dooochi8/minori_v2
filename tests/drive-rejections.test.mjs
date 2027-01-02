import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { scenarioOutcome } from "../scripts/drive-rejections.mjs";
import { renderReport, repositoryRoot, runPaths } from "../scripts/verify-app.mjs";

const PASSES = `async ({ step, expect }) => {
  expect(true, "");
  await step("ログイン");
}`;
const sleep = (ms) => `await new Promise((resolve) => setTimeout(resolve, ${ms}));`;

function runChild(args) {
  return spawnSync(process.execPath, args, {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, MINORI_PLAYWRIGHT_MODULE: path.join(repositoryRoot, "tests/helpers/fake-playwright.mjs") },
  });
}

async function runSuite(t, scenarios) {
  const source = await mkdtemp(path.join(tmpdir(), "drive-rejections-"));
  const { runDirectory, evidenceDirectory } = runPaths(`.${path.basename(source)}`);
  t.after(() => Promise.all([source, runDirectory].map((directory) => rm(directory, { recursive: true, force: true }))));
  await mkdir(evidenceDirectory, { recursive: true });
  const files = [];
  for (const [name, body] of Object.entries(scenarios)) {
    const file = path.join(source, `${name}.mjs`);
    await writeFile(file, `export default ${body};\n`);
    files.push(file);
  }
  const child = runChild([path.join(repositoryRoot, "tests/helpers/drive-rejections-child.mjs"), path.basename(runDirectory), ...files]);
  const evidence = [];
  for (const name of (await readdir(evidenceDirectory)).toSorted()) {
    const directory = path.join(evidenceDirectory, name);
    evidence.push({ directory, result: JSON.parse(await readFile(path.join(directory, "result.json"), "utf8")), files: await readdir(directory) });
  }
  const judged = (scenario) => evidence.find(({ result }) => result.scenario === scenario && result.retakeOf === null);
  const retaken = (scenario) => evidence.find(({ result }) => result.scenario === scenario && result.retakeOf !== null);
  return { child, judged, retaken };
}

test("どこも待っていない失敗は、そのシナリオだけを失敗にし、残りのシナリオと撮り直しを続けて証跡を残す", async (t) => {
  const causes = {
    "wait-times-out-first": [/^Error: click: Timeout/u, /1 件あった: Error: waitForResponse: Timeout 10ms exceeded/u],
    "closed-while-waiting": [/^Error: click: Timeout/u, /1 件あった: Error: waitForResponse: Target page, context or browser has been closed/u],
    "forgotten-wait": [/^どこも待っていない失敗（unhandled rejection）が 1 件あった: Error: waitForResponse: Timeout 10ms exceeded/u],
  };
  const { child, judged, retaken } = await runSuite(t, {
    "wait-times-out-first": `async ({ page }) => {
      const response = page.waitForResponse(() => false, { timeout: 10 });
      ${sleep(50)}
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
      ${sleep(50)}
      expect(true, "");
      await step("ログイン");
    }`,
    passes: PASSES,
  });
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stdout, /シナリオ 4 本: 成功 1 \/ 失敗 3/u, child.stderr);
  for (const [name, patterns] of Object.entries(causes)) {
    for (const { result, files } of [judged(name), retaken(name)]) {
      assert.equal(result.status, "failed", name);
      for (const pattern of patterns) assert.match(result.error, pattern, name);
      for (const file of ["summary.md", "failure.png"]) assert.ok(files.includes(file), `${name} ${file}`);
    }
    for (const file of ["trace.zip", "video.webm"]) assert.ok(retaken(name).files.includes(file), `${name} ${file}`);
  }
  assert.deepEqual([judged("passes").result.status, judged("passes").result.error, retaken("passes")], ["passed", null, undefined]);
});

test("待っていない失敗のあとに終わらないシナリオは、猶予のあとで打ち切って残りを回す", async (t) => {
  const { child, judged } = await runSuite(t, {
    "never-ends": `({ page }) => {
      page.waitForResponse(() => false, { timeout: 10 });
      return new Promise(() => undefined);
    }`,
    passes: PASSES,
  });
  assert.match(child.stdout, /シナリオ 2 本: 成功 1 \/ 失敗 1/u, child.stderr);
  assert.equal(child.status, 1, child.stderr);
  assert.match(judged("never-ends").result.error, /^Error: どこも待っていない失敗のあと 200ms たってもシナリオが終わらないので打ち切った[^]+waitForResponse: Timeout 10ms exceeded/u);
});

test("打ち切ったシナリオに残った処理は、次のシナリオの D1 に触れられず、全体の終了も止めない", async (t) => {
  const { child, judged } = await runSuite(t, {
    "keeps-looping": `async ({ page, grantOperator }) => {
      page.waitForResponse(() => false, { timeout: 10 });
      await new Promise((resolve) => { globalThis.nextScenarioStarted = resolve; });
      globalThis.lateWrite = await grantOperator({ email: "a@example.invalid" }).then(() => "書けた", (error) => error.message);
      while (true) ${sleep(20)}
    }`,
    "next-scenario": `async ({ step, expect, grantOperator }) => {
      await grantOperator({ email: "b@example.invalid" });
      globalThis.nextScenarioStarted();
      ${sleep(50)}
      expect(globalThis.lateWrite.includes("keeps-looping.mjs は終わっている"), globalThis.lateWrite);
      await step("ログイン");
    }`,
  });
  assert.equal(child.signal, null);
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stdout, /シナリオ 2 本: 成功 1 \/ 失敗 1/u, child.stderr);
  assert.equal(judged("next-scenario").result.status, "passed");
});

test("先に失敗した応答待ちを後から待てば、猶予を過ぎても待っていない失敗に数えない", async (t) => {
  const late = `const response = page.waitForResponse(() => false, { timeout: 10 });\n${sleep(50)}`;
  const { child, judged } = await runSuite(t, {
    "awaited-later": `async ({ page, expectNoProblems }) => {
      ${late}
      expectNoProblems("一覧", ["行がない"]);
      await response;
    }`,
    "caught-later": `async ({ page, step, expect }) => {
      ${late}
      await response.catch(() => undefined);
      ${sleep(300)}
      expect(true, "");
      await step("ログイン");
    }`,
  });
  assert.match(child.stdout, /シナリオ 2 本: 成功 1 \/ 失敗 1/u, child.stderr);
  const { error } = judged("awaited-later").result;
  assert.match(error, /^Error: Error: waitForResponse: Timeout 10ms exceeded[^]+一覧: 行がない/u);
  assert.doesNotMatch(error, /どこも待っていない/u);
  assert.equal(judged("caught-later").result.status, "passed");
});

test("結果を書いたあとに届いた失敗は、次のシナリオのせいにせず、元のシナリオの名前を出して終了コードを 1 にする", async (t) => {
  const { child, judged } = await runSuite(t, {
    "leaves-work": `async (context) => {
      (async () => {
        await new Promise((resolve) => { globalThis.nextScenarioStarted = resolve; });
        throw new Error("後から届いた");
      })();
      await (${PASSES})(context);
    }`,
    "next-scenario": `async (context) => {
      globalThis.nextScenarioStarted();
      ${sleep(50)}
      await (${PASSES})(context);
    }`,
  });
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stdout, /シナリオ 2 本: 成功 2 \/ 失敗 0/u);
  assert.match(child.stderr, /失敗: \S*leaves-work\.mjs の結果を書いたあとに、どこも待っていない失敗が届いた:\nError: 後から届いた/u);
  assert.equal(judged("next-scenario").result.status, "passed");
});

test("シナリオの外の待っていない失敗は、集めずにプロセスを止める", () => {
  const module = pathToFileURL(path.join(repositoryRoot, "scripts/drive-rejections.mjs")).href;
  const child = runChild(["--input-type=module", "--eval", `
    import { collectRejections } from ${JSON.stringify(module)};
    await collectRejections("済んだシナリオ", 10, async () => undefined);
    Promise.reject(new Error("シナリオの外"));
    setTimeout(() => console.log("止まらなかった"), 100);
  `]);
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /シナリオの外/u);
  assert.equal(child.stdout, "");
});

test("値のない理由で落ちても成功にせず、撮れなかった failure.png は report に載せない", () => {
  assert.deepEqual(scenarioOutcome({ error: undefined }, []), { status: "failed", error: "undefined" });
  assert.match(scenarioOutcome(null, [Object.create(null)]).error, /1 件あった: \[Object: null prototype\]/u);
  const report = (failureScreenshot) => renderReport({
    run: { runId: "run", git: { head: "a", dirty: false } },
    scenarios: [{ directory: path.join(repositoryRoot, "evidence/x"), result: { scenario: "x", status: "failed", viewport: { width: 1, height: 1 }, steps: [], consoleErrors: [], serverErrors: [], error: "理由", failureScreenshot } }],
    verify: null,
  });
  assert.match(report("failure.png"), /evidence\/x\/failure\.png/u);
  assert.doesNotMatch(report(null), /failure\.png/u);
});
