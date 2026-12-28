import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createDriveCoverage, servedSource, toRawCoverage } from "../scripts/drive-coverage.mjs";

const webOrigin = "http://localhost:5901";
const root = "/repo";

test("画面のサーバーが配った app の .ts と .tsx だけを、リポジトリの元のファイルへ戻す", () => {
  assert.equal(servedSource(`${webOrigin}/app/routes/home.tsx?t=1`, webOrigin, root), "file:///repo/apps/client/app/routes/home.tsx");
  assert.equal(servedSource(`${webOrigin}/app/%E5%9C%92.ts`, webOrigin, root), "file:///repo/apps/client/app/%E5%9C%92.ts");
  for (const url of [`${webOrigin}/node_modules/.vite/deps/react.js`, `${webOrigin}/app/root.css`, `${webOrigin}/app/types.d.ts`, `${webOrigin}/@vite/client`, "", "http://localhost:8901/app/routes/home.tsx"]) {
    assert.equal(servedSource(url, webOrigin, root), null, url);
  }
});

const executed = (file, { length, count = 1 }) => ({ url: `${webOrigin}${file}`, functions: [{ functionName: "", ranges: [{ startOffset: 0, endOffset: length, count }] }] });

test("実行したコードの本文をサーバーから1度だけ読み直し、長さの違う本文と読めない本文は使わずに件数を残す", async () => {
  const texts = { "/app/a.ts": "let a;", "/app/changed.ts": "let changed;", "/app/gone.ts": null };
  const asked = [];
  const read = async (url) => {
    asked.push(new URL(url).pathname);
    return texts[new URL(url).pathname];
  };
  const [first, again] = [executed("/app/a.ts", { length: 6 }), executed("/app/a.ts", { length: 6, count: 2 })];
  const entries = [first, again, executed("/app/changed.ts", { length: 3 }), executed("/app/gone.ts", { length: 3 }), executed("/@vite/client", { length: 3, count: 9 }), { url: "", functions: [] }];
  assert.deepEqual(await toRawCoverage(entries, { webOrigin, root, read }), {
    result: [first, again].map(({ functions }) => ({ url: "file:///repo/apps/client/app/a.ts", source: "let a;", functions })),
    unreadable: 2,
    loads: 3,
  });
  assert.deepEqual(asked, ["/app/a.ts", "/app/changed.ts", "/app/gone.ts"]);
  assert.deepEqual(await toRawCoverage([], { webOrigin, root, read }), { result: [], unreadable: 0, loads: 0 });
});

test("既定では、動いているサーバーから本文を読み、200 以外は読めなかったものとする", async (t) => {
  const server = createServer((request, response) => {
    response.statusCode = request.url === "/app/a.ts" ? 200 : 404;
    response.end("let a;");
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const entries = ["a", "b"].map((name) => ({ ...executed("", { length: 6 }), url: `${origin}/app/${name}.ts` }));
  const { result, unreadable } = await toRawCoverage(entries, { webOrigin: origin, root });
  assert.deepEqual([result.map(({ source }) => source), unreadable], [["let a;"], 1]);
});

function fakePage(result) {
  const sent = [];
  const page = new EventEmitter();
  const session = {
    send: async (method, parameters) => {
      sent.push([method, parameters]);
      return method === "Profiler.takePreciseCoverage" ? { result } : {};
    },
  };
  const mainFrame = {};
  const respond = (address, { navigation = false, frame = mainFrame, status = 200 } = {}) => {
    page.emit("response", { url: () => `${webOrigin}${address}`, status: () => status, frame: () => frame, request: () => ({ isNavigationRequest: () => navigation }) });
  };
  const load = (address, { code = "/app/root.tsx", ...options } = {}) => {
    respond(address, { navigation: true });
    respond(code, options);
    page.emit("load");
  };
  return { page: Object.assign(page, { mainFrame: () => mainFrame, context: () => ({ newCDPSession: async () => session }) }), sent, load, respond };
}

function place(t) {
  const parent = mkdtempSync(path.join(tmpdir(), "drive-coverage-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return path.join(parent, "raw");
}

test("ブロックごとの回数を記録し、シナリオごとのファイルに書いて、数えられない本文の件数を知らせる", async (t) => {
  const directory = place(t);
  const lines = [];
  const options = { directory, webOrigin, root, read: async () => "let a;", log: (line) => lines.push(line) };
  const { page, sent, load } = fakePage([executed("/app/a.ts", { length: 6, count: 2 }), executed("/app/b.ts", { length: 9 })]);
  const coverage = createDriveCoverage({ ...options, name: "run-1-home" });
  await coverage.start(page);
  load("/login");
  load("/");
  await coverage.finish();
  assert.deepEqual(sent, [["Profiler.enable", undefined], ["Profiler.startPreciseCoverage", { callCount: true, detailed: true }], ["Profiler.takePreciseCoverage", undefined]]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(directory, "browser-run-1-home.json"), "utf8")).result.map(({ url }) => url), ["file:///repo/apps/client/app/a.ts"]);
  assert.deepEqual(lines, ["drive-coverage: run-1-home で、実行したコードの本文を読み直せなかった 1 件は、届いた分岐を数えられない。"]);

  const complete = createDriveCoverage({ ...options, name: "run-2-home" });
  await complete.start(fakePage([executed("/app/a.ts", { length: 6 })]).page);
  await complete.finish();
  assert.equal(lines.length, 1);
});

test("悪い例: 画面を読み込み直して前の画面の記録が消えたら、少ない記録のまま進めずに止める", async (t) => {
  const directory = place(t);
  const { page, load } = fakePage([executed("/app/a.ts", { length: 6 })]);
  const coverage = createDriveCoverage({ directory, name: "home", webOrigin, root, read: async () => "let a;" });
  assert.deepEqual(coverage.launchOptions, { args: ["--enable-features=CDPScreenshotNewSurface,RenderDocument:level/crashed-frame"] });
  await coverage.start(page);
  load("/login");
  load("/register");
  await assert.rejects(coverage.finish(), /home は画面を 2 回読み込んだのに、実行の記録は 1 回分しかない/u);
  assert.equal(existsSync(directory), false);
});

test("アプリのコードが動かない画面は、読み込んだ回数に数えない", async (t) => {
  const { page, load, respond } = fakePage([executed("/app/a.ts", { length: 6 })]);
  const coverage = createDriveCoverage({ directory: place(t), name: "home", webOrigin, root, read: async () => "let a;" });
  await coverage.start(page);
  load("/login");
  page.emit("load");
  load("/login", { code: "/@vite/client" });
  load("/login", { status: 500 });
  load("/login", { frame: {} });
  respond("/app/late.tsx");
  load("/brand/mark.webp", { code: "/brand/mark.webp" });
  await assert.doesNotReject(coverage.finish());
});

test("NODE_V8_COVERAGE がないふだんの drive では、ブラウザの起動も記録も変えない", async () => {
  for (const directory of [undefined, ""]) {
    const { page, sent } = fakePage([]);
    const coverage = createDriveCoverage({ directory, name: "home", webOrigin, root });
    await coverage.start(page);
    await coverage.finish();
    assert.deepEqual([coverage.launchOptions, sent, page.listenerCount("load")], [{}, [], 0]);
  }
});
