import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createDriveCoverage, servedSource, toRawCoverage } from "../scripts/drive-coverage.mjs";

const webOrigin = "http://localhost:5901";
const root = "/repo";

test("画面のサーバーが配った app の .ts と .tsx だけを、リポジトリの元のファイルへ戻す", () => {
  assert.equal(servedSource(`${webOrigin}/app/routes/home.tsx?t=1`, webOrigin, root), "file:///repo/apps/client/app/routes/home.tsx");
  assert.equal(servedSource(`${webOrigin}/app/%E5%9C%92.ts`, webOrigin, root), "file:///repo/apps/client/app/%E5%9C%92.ts");
  for (const url of [`${webOrigin}/node_modules/.vite/deps/react.js`, `${webOrigin}/app/root.css`, `${webOrigin}/app/types.d.ts`, `${webOrigin}/@vite/client`, "http://localhost:8901/app/routes/home.tsx"]) {
    assert.equal(servedSource(url, webOrigin, root), null, url);
  }
});

test("配られた本文を残し、対象外のコードと本文を読めなかったコードを除く", () => {
  const functions = [{ functionName: "", ranges: [] }];
  const entries = [
    { url: `${webOrigin}/app/a.ts`, source: "1;", functions },
    { url: `${webOrigin}/app/b.ts`, functions },
    { url: `${webOrigin}/@vite/client`, source: "2;", functions },
  ];
  assert.deepEqual(toRawCoverage(entries, { webOrigin, root }), { result: [{ url: "file:///repo/apps/client/app/a.ts", source: "1;", functions }] });
});

function fakePage(entries) {
  const calls = [];
  const coverage = {
    startJSCoverage: async (options) => { calls.push(options); },
    stopJSCoverage: async () => entries,
  };
  return { page: { coverage }, calls };
}

test("画面を移っても記録を続け、シナリオごとのファイルに書く", async (t) => {
  const parent = mkdtempSync(path.join(tmpdir(), "drive-coverage-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const directory = path.join(parent, "raw");
  const { page, calls } = fakePage([{ url: `${webOrigin}/app/a.ts`, source: "1;", functions: [] }]);
  const coverage = createDriveCoverage({ directory, name: "run-1-home", webOrigin, root });
  await coverage.start(page);
  await coverage.finish(page);
  assert.deepEqual(calls, [{ resetOnNavigation: false }]);
  assert.equal(JSON.parse(readFileSync(path.join(directory, "browser-run-1-home.json"), "utf8")).result.length, 1);
});

test("NODE_V8_COVERAGE がないふだんの drive では、ブラウザの記録を始めない", async () => {
  for (const directory of [undefined, ""]) {
    const { page, calls } = fakePage([]);
    const coverage = createDriveCoverage({ directory, name: "home", webOrigin, root });
    await coverage.start(page);
    await coverage.finish(page);
    assert.deepEqual(calls, []);
  }
  assert.equal(existsSync("browser-home.json"), false);
});
