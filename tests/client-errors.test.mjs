import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import fc from "fast-check";
import ts from "typescript";
import {
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_NAMES,
  CLIENT_ERROR_REPORT_MAX_BYTES,
  CLIENT_ERROR_SCREENS,
  CLIENT_ERROR_SOURCES,
  isClientErrorReport,
  isOpsClientErrorGroup,
} from "../packages/contracts/dist/index.js";

import {
  CLIENT_ERROR_REPORTS_PER_VISIT,
  classifyClientError,
  classifyRouteError,
  clientErrorScreen,
  createClientErrorReporter,
  listenForClientErrors,
} from "../apps/client/dist/types/app/client-errors/model.js";

const ROUTES_FILE = new URL("../apps/client/app/routes.ts", import.meta.url);
const VOCABULARY = new Set([...CLIENT_ERROR_SOURCES, ...CLIENT_ERROR_KINDS, ...CLIENT_ERROR_SCREENS]);
const PERSONAL = "山田花子 hanako@example.test 090-1234-5678 さくら組のたろうくん";

function flush() {
  return new Promise((resolve) => queueMicrotask(resolve)).then(() => new Promise((resolve) => queueMicrotask(resolve)));
}

function recorder() {
  const sent = [];
  return { sent, send: async (report) => { sent.push(JSON.stringify(report)); } };
}

function routeCalls(sourceText) {
  const source = ts.createSourceFile("routes.ts", sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const calls = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["index", "route"].includes(node.expression.text)) {
      const literals = node.arguments.filter(ts.isStringLiteral).map((argument) => argument.text);
      const [path, file] = node.expression.text === "index" ? ["", literals[0]] : literals;
      calls.push([path, /^routes\/(.+)\.tsx$/u.exec(file)?.[1]]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

test("画面名の語彙は routes.ts の画面のファイル名と「不明」で、ルート ID からそのまま取る", async () => {
  const entries = routeCalls(await readFile(ROUTES_FILE, "utf8"));
  assert.ok(entries.length >= 20);
  assert.ok(entries.some(([path, file]) => path === "" && file === "home"));
  const files = new Set(entries.map(([, file]) => file));
  assert.deepEqual([...CLIENT_ERROR_SCREENS].sort(), [...files, "unknown"].sort(), "契約の語彙と routes.ts の画面が一致する");
  for (const file of files) assert.equal(clientErrorScreen(`routes/${file}`), file);
});

test("ルート ID がない・形の違うときは画面名に入れず unknown にする", () => {
  for (const routeId of [undefined, "", "root", "0-1", "routes/", "routes/unknown-screen", "routes/runs/abc", `routes/${PERSONAL}`, "routes/__proto__", "routes/constructor", "mail"]) {
    assert.equal(clientErrorScreen(routeId), "unknown", String(routeId));
  }
});

test("例外は名前だけで分類し、文面は使わない（読み込みの失敗だけは文面で見分けて module_load にする）", () => {
  assert.equal(classifyClientError(new TypeError(PERSONAL)), "TypeError");
  assert.equal(classifyClientError(new RangeError("x")), "RangeError");
  assert.equal(classifyClientError(new Error(PERSONAL)), "Error");
  assert.equal(classifyClientError(new DOMException(PERSONAL, "QuotaExceededError")), "QuotaExceededError");
  assert.equal(classifyClientError(new DOMException("x", "DataCloneError")), "other");
  assert.equal(classifyClientError(new TypeError("Failed to fetch dynamically imported module: https://minori.test/assets/mail.js")), "module_load");
  assert.equal(classifyClientError(new TypeError("Importing a module script failed.")), "module_load");
  class HttpFailure extends Error { name = "HttpFailure"; }
  assert.equal(classifyClientError(new HttpFailure(PERSONAL)), "other");
  const disguised = new Error("x");
  disguised.name = "route_response";
  assert.equal(classifyClientError(disguised), "other", "分類名を名乗る例外を分類名にしない");
  for (const value of [PERSONAL, null, undefined, 0, { name: "TypeError", message: PERSONAL }, [new Error("x")]]) {
    assert.equal(classifyClientError(value), "non_error");
  }
  assert.equal(classifyRouteError({ status: 404, data: PERSONAL }, true), "route_response");
  assert.equal(classifyRouteError(new RangeError(PERSONAL), false), "RangeError");
});

test("どんな例外・URLでも、送る報告は契約の語彙だけでできていて、文面を含まない（性質試験）", async () => {
  const error = fc.oneof(
    fc.tuple(fc.constantFrom(Error, TypeError, RangeError, SyntaxError, ReferenceError), fc.string()).map(([Kind, message]) => new Kind(message)),
    fc.tuple(fc.string(), fc.string()).map(([message, name]) => new DOMException(message, name)),
    fc.tuple(fc.string(), fc.string()).map(([message, name]) => Object.assign(new Error(message), { name })),
    fc.anything(),
  );
  const routeId = fc.oneof(fc.constant(undefined), fc.string(), fc.string().map((text) => `routes/${text}`), fc.constantFrom(...CLIENT_ERROR_SCREENS).map((screen) => `routes/${screen}`));
  await fc.assert(fc.asyncProperty(fc.constantFrom(...CLIENT_ERROR_SOURCES), error, routeId, async (source, value, id) => {
    const { sent, send } = recorder();
    const reporter = createClientErrorReporter(send);
    assert.equal(reporter.report({ source, kind: classifyClientError(value), screen: clientErrorScreen(id) }), true);
    await flush();
    assert.equal(sent.length, 1);
    const body = JSON.parse(sent[0]);
    assert.ok(isClientErrorReport(body));
    assert.ok(Object.values(body).every((field) => VOCABULARY.has(field)));
    assert.ok(new TextEncoder().encode(sent[0]).byteLength <= CLIENT_ERROR_REPORT_MAX_BYTES);
  }), { numRuns: 500 });
});

test("最長の報告も API の上限に収まる", () => {
  const longest = (values) => values.reduce((a, b) => (b.length > a.length ? b : a));
  const body = JSON.stringify({ source: longest(CLIENT_ERROR_SOURCES), kind: longest(CLIENT_ERROR_KINDS), screen: longest(CLIENT_ERROR_SCREENS) });
  assert.ok(new TextEncoder().encode(body).byteLength <= CLIENT_ERROR_REPORT_MAX_BYTES, body);
  assert.deepEqual(CLIENT_ERROR_KINDS.slice(0, CLIENT_ERROR_NAMES.length), [...CLIENT_ERROR_NAMES]);
});

test("画面を開くたびに、同じ組み合わせは1回・合わせて5種類まで送り、次に画面を開くと数え直す", async () => {
  const { sent, send } = recorder();
  const reporter = createClientErrorReporter(send);
  const report = reporter.report;
  const base = { source: "window_error", kind: "TypeError", screen: "home" };
  assert.equal(report(base), true);
  assert.equal(report({ ...base }), false, "同じ組み合わせは送らない（例外が繰り返しても1件）");
  for (const kind of ["Error", "RangeError", "SyntaxError", "URIError"]) assert.equal(report({ ...base, kind }), true);
  assert.equal(report({ ...base, kind: "EvalError" }), false, `${CLIENT_ERROR_REPORTS_PER_VISIT}種類を超えたら送らない`);
  await flush();
  assert.equal(sent.length, CLIENT_ERROR_REPORTS_PER_VISIT);
  reporter.startVisit();
  assert.equal(report(base), true, "次に画面を開いたら同じ組み合わせも送る");
  assert.equal(report(base), false);
  await flush();
  assert.equal(sent.length, CLIENT_ERROR_REPORTS_PER_VISIT + 1);
});

test("送信の失敗（同期の例外・拒否）は飲み込み、新しい未処理の失敗を作らない", async () => {
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    const throwing = createClientErrorReporter(() => { throw new Error("offline"); });
    const rejecting = createClientErrorReporter(() => Promise.reject(new TypeError("Failed to fetch")));
    assert.equal(throwing.report({ source: "render", kind: "Error", screen: "home" }), true);
    assert.equal(rejecting.report({ source: "render", kind: "Error", screen: "home" }), true);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  assert.deepEqual(rejections, []);
});

test("window の error と unhandledrejection を、文面を除いて報告し、ResizeObserver の無害な警告は数えず、signal で外れる", async () => {
  const target = new EventTarget();
  let screen = "nurie";
  const { sent, send } = recorder();
  const controller = new AbortController();
  listenForClientErrors(target, createClientErrorReporter(send), () => screen, controller.signal);

  target.dispatchEvent(Object.assign(new Event("error"), { error: new TypeError(PERSONAL), message: PERSONAL, filename: "https://minori.test/a.js" }));
  screen = "run";
  target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new DOMException(PERSONAL, "AbortError") }));
  target.dispatchEvent(Object.assign(new Event("error"), { error: null, message: "ResizeObserver loop completed with undelivered notifications." }));
  target.dispatchEvent(Object.assign(new Event("error"), { error: null, message: "Script error." }));
  await flush();
  assert.deepEqual(sent.map((body) => JSON.parse(body)), [
    { source: "window_error", kind: "TypeError", screen: "nurie" },
    { source: "unhandled_rejection", kind: "AbortError", screen: "run" },
    { source: "window_error", kind: "non_error", screen: "run" },
  ]);
  assert.ok(sent.every((body) => !body.includes("山田") && !body.includes("hanako") && !body.includes("minori.test")));

  controller.abort();
  target.dispatchEvent(Object.assign(new Event("error"), { error: new RangeError("after abort") }));
  await flush();
  assert.equal(sent.length, 3);
});

test("運営の集計の1行も同じ語彙で、件数は1以上の整数", () => {
  assert.equal(isOpsClientErrorGroup({ source: "render", kind: "Error", screen: "home", count: 1 }), true);
  for (const bad of [
    { source: "render", kind: "Error", screen: "home", count: 0 },
    { source: "render", kind: "Error", screen: "home", count: 1.5 },
    { source: "render", kind: "Error", screen: "/runs/x", count: 1 },
    { source: "render", kind: "Error", screen: "home" },
    { source: "render", kind: "Error", screen: "home", count: 1, message: "x" },
  ]) assert.equal(isOpsClientErrorGroup(bad), false, JSON.stringify(bad));
});
