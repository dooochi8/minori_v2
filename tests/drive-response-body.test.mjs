import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const scenariosDirectory = new URL("../.agents/skills/verify/scenarios/", import.meta.url);
const BODY_READERS = new Set(["json", "text", "body"]);
const LISTENER_METHODS = new Set(["on", "once", "addListener", "prependListener"]);
const PASS_THROUGH = [ts.isParenthesizedExpression, ts.isAwaitExpression, ts.isNonNullExpression];
const REMEDY = "状態は response.status() で確かめ、本文は page.evaluate 内の fetch で取り直すか、page.route の route.fetch() で受ける";

function calleeName(call) {
  const { expression } = call;
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

function isResponseEventName(node) {
  return node !== undefined && ts.isStringLiteralLike(node) && node.text === "response";
}

function isPageResponseCall(call) {
  const name = calleeName(call);
  return name === "waitForResponse" || (name === "waitForEvent" && isResponseEventName(call.arguments[0]));
}

function responseCallbacks(call) {
  const name = calleeName(call);
  if (name === "waitForResponse") return call.arguments.slice(0, 1);
  if (name === "waitForEvent" && isResponseEventName(call.arguments[0])) return call.arguments.slice(1, 2);
  if (LISTENER_METHODS.has(name) && isResponseEventName(call.arguments[0])) return call.arguments.slice(1, 2);
  return [];
}

function isFunctionLike(node) {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function returnedExpressions(fn) {
  if (fn.body === undefined) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const returned = [];
  const visit = (node) => {
    if (node !== fn && isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression !== undefined) returned.push(node.expression);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return returned;
}

function programFor(sourceFile) {
  const host = {
    fileExists: (name) => name === sourceFile.fileName,
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => "",
    getDefaultLibFileName: () => "lib.d.ts",
    getNewLine: () => "\n",
    getSourceFile: (name) => (name === sourceFile.fileName ? sourceFile : undefined),
    readFile: () => undefined,
    useCaseSensitiveFileNames: () => true,
    writeFile: () => undefined,
  };
  return ts.createProgram({ rootNames: [sourceFile.fileName], options: { allowJs: true, noLib: true, noResolve: true, types: [] }, host });
}

function pageResponseBodyReads(text, fileName = "scenario.mjs") {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const checker = programFor(sourceFile).getTypeChecker();
  const tainted = new Set();
  const symbolOf = (identifier) => checker.getSymbolAtLocation(identifier);

  const isTainted = (expression) => {
    const inner = PASS_THROUGH.find((is) => is(expression));
    if (inner !== undefined) return isTainted(expression.expression);
    if (ts.isConditionalExpression(expression)) return isTainted(expression.whenTrue) || isTainted(expression.whenFalse);
    if (ts.isBinaryExpression(expression)) {
      const kind = expression.operatorToken.kind;
      if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        return isTainted(expression.left) || isTainted(expression.right);
      }
      return false;
    }
    if (ts.isIdentifier(expression)) return tainted.has(symbolOf(expression));
    if (ts.isCallExpression(expression)) {
      if (isPageResponseCall(expression)) return true;
      return ts.isIdentifier(expression.expression) && tainted.has(symbolOf(expression.expression));
    }
    return false;
  };

  const taint = (identifier) => {
    const symbol = symbolOf(identifier);
    if (symbol === undefined || tainted.has(symbol)) return false;
    tainted.add(symbol);
    return true;
  };

  const propagate = (node) => {
    if (ts.isCallExpression(node)) {
      return responseCallbacks(node)
        .filter((callback) => isFunctionLike(callback) && callback.parameters.length > 0 && ts.isIdentifier(callback.parameters[0].name))
        .map((callback) => taint(callback.parameters[0].name))
        .some(Boolean);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      if (isFunctionLike(node.initializer)) return returnedExpressions(node.initializer).some(isTainted) && taint(node.name);
      return isTainted(node.initializer) && taint(node.name);
    }
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) return returnedExpressions(node).some(isTainted) && taint(node.name);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      return isTainted(node.right) && taint(node.left);
    }
    return false;
  };

  for (let changed = true; changed;) {
    changed = false;
    walk(sourceFile, (node) => {
      if (propagate(node)) changed = true;
    });
  }

  const reads = [];
  walk(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || node.arguments.length > 0 || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    if (!BODY_READERS.has(method) || !isTainted(node.expression.expression)) return;
    reads.push({ line: sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1, method });
  });
  return reads;
}

function describeRead(file, { line, method }) {
  return `${file}:${line} が waitForResponse・page.on("response") で受けた応答の .${method}() を読んでいる。` +
    `画面が遷移すると「Response body is not available for a response that was navigated away from.」でタイミング次第で落ちる（HIRANO-537、HIRANO-649）。${REMEDY}。`;
}

async function scenarioFiles(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    if (entry.isDirectory()) return scenarioFiles(new URL(`${entry.name}/`, directory), `${prefix}${entry.name}/`);
    return entry.name.endsWith(".mjs") ? [`${prefix}${entry.name}`] : [];
  }));
  return nested.flat();
}

const lines = (...rows) => rows.join("\n");

test("drive シナリオは waitForResponse・page.on(\"response\") で受けた応答の本文を読まない", async () => {
  const files = await scenarioFiles(scenariosDirectory);
  assert.ok(files.length > 0, "シナリオが1件も見つからない");
  const problems = [];
  for (const file of files) {
    const text = await readFile(new URL(file, scenariosDirectory), "utf8");
    problems.push(...pageResponseBodyReads(text, file).map((read) => describeRead(`.agents/skills/verify/scenarios/${file}`, read)));
  }
  assert.deepEqual(problems, []);
});

test("waitForResponse の約束を await した応答の json() を、行番号と代わりの書き方つきで止める", () => {
  const reads = pageResponseBodyReads(lines(
    "export default async function scenario({ page }) {",
    "  const shared = page.waitForResponse((response) => response.url().endsWith(\"/shares\"));",
    "  await page.getByRole(\"button\", { name: \"共有\" }).click();",
    "  const response = await shared;",
    "  const body = await response.json();",
    "  return body;",
    "}",
  ));
  assert.deepEqual(reads, [{ line: 5, method: "json" }]);
  const message = describeRead("scenarios/bad.mjs", reads[0]);
  assert.match(message, /^scenarios\/bad\.mjs:5 が .*\.json\(\) を読んでいる/u);
  assert.match(message, /navigated away from/u);
  assert.match(message, /page\.evaluate 内の fetch/u);
  assert.match(message, /route\.fetch\(\)/u);
});

test("await した waitForResponse の戻り値・括弧の中・text と body・条件式の片側も止める", () => {
  const reads = pageResponseBodyReads(lines(
    "export default async function scenario({ page, checks }) {",
    "  const direct = await page.waitForResponse(\"**/usage\");",
    "  await direct.text();",
    "  await (await page.waitForResponse(\"**/usage\")).body();",
    "  const maybe = checks ? page.waitForResponse(\"**/session\") : null;",
    "  const answered = await maybe;",
    "  if (answered !== null) await answered.json();",
    "  const event = await page.waitForEvent(\"response\");",
    "  await event.json();",
    "}",
  ));
  assert.deepEqual(reads, [
    { line: 3, method: "text" },
    { line: 4, method: "body" },
    { line: 7, method: "json" },
    { line: 9, method: "json" },
  ]);
});

test("waitForResponse を返す補助関数や page.on(\"response\") の受け手、述語の中で読む本文も止める", () => {
  const reads = pageResponseBodyReads(lines(
    "function historyRequest(page) {",
    "  return page.waitForResponse((response) => response.url().endsWith(\"/ai-runs\"));",
    "}",
    "const usageRequest = (page) => page.waitForResponse(\"**/usage\");",
    "export default async function scenario({ page }) {",
    "  page.on(\"response\", async (response) => { await response.json(); });",
    "  const history = await historyRequest(page);",
    "  await history.json();",
    "  await (await usageRequest(page)).text();",
    "  await page.waitForResponse(async (candidate) => (await candidate.json()).ok);",
    "}",
  ));
  assert.deepEqual(reads, [
    { line: 6, method: "json" },
    { line: 8, method: "json" },
    { line: 9, method: "text" },
    { line: 10, method: "json" },
  ]);
});

test("page.evaluate 内の fetch・route.fetch()・status() だけを見る応答・ほかのイベントは止めない", () => {
  const reads = pageResponseBodyReads(lines(
    "export default async function scenario({ page }) {",
    "  page.on(\"console\", (message) => message.text());",
    "  const shared = page.waitForResponse(\"**/shares\");",
    "  await page.getByRole(\"button\", { name: \"共有\" }).click();",
    "  const response = await shared;",
    "  const status = response.status();",
    "  const usage = await page.evaluate(async (path) => (await fetch(path)).json(), new URL(response.url()).pathname);",
    "  await page.route(\"**/features\", async (route) => {",
    "    const upstream = await route.fetch();",
    "    await route.fulfill({ response: upstream, json: await upstream.json() });",
    "  });",
    "  const text = await page.getByRole(\"status\").textContent();",
    "  return { status, usage, text };",
    "}",
  ));
  assert.deepEqual(reads, []);
});
