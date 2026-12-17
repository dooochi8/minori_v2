import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { isFunctionLike } from "../scripts/typescript-ast.mjs";

const repositoryRoot = new URL("../", import.meta.url);
const ASSIGNMENTS = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken]);
const REVIEWED_DEFERRED_FLAGS = {
  "apps/client/app/mail-compose/components.tsx": ["revealNoticeAfterRequest"],
  "apps/client/app/routes/home.tsx": ["focusAfterRetry"],
};

function booleanLiteral(node) {
  if (node?.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node?.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

function isUseRefCall(node) {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  return (ts.isIdentifier(callee) && callee.text === "useRef") || (ts.isPropertyAccessExpression(callee) && callee.name.text === "useRef");
}

function unwrap(node) {
  let current = node;
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isNonNullExpression(current) || ts.isSatisfiesExpression(current))) current = current.expression;
  return current;
}

function visitAll(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => visitAll(child, visit));
}

function booleanRefs(source) {
  const refs = new Map();
  visitAll(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return;
    const initializer = unwrap(node.initializer);
    if (initializer && isUseRefCall(initializer)) {
      const initial = booleanLiteral(unwrap(initializer.arguments[0]));
      if (initial !== null) refs.set(node.name.text, { name: node.name.text, initial });
    }
  });
  let grew = true;
  while (grew) {
    grew = false;
    visitAll(source, (node) => {
      if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || refs.has(node.name.text)) return;
      const initializer = unwrap(node.initializer);
      if (initializer && ts.isIdentifier(initializer) && refs.has(initializer.text)) {
        refs.set(node.name.text, refs.get(initializer.text));
        grew = true;
      }
    });
  }
  return refs;
}

function currentTarget(node) {
  const target = unwrap(node);
  if (ts.isPropertyAccessExpression(target) && target.name.text === "current") return unwrap(target.expression);
  if (ts.isElementAccessExpression(target) && ts.isStringLiteralLike(target.argumentExpression) && target.argumentExpression.text === "current") return unwrap(target.expression);
  return null;
}

function flagWrite(node, refs) {
  if (!ts.isBinaryExpression(node) || !ASSIGNMENTS.has(node.operatorToken.kind)) return null;
  const target = currentTarget(node.left);
  if (!target || !ts.isIdentifier(target) || !refs.has(target.text)) return null;
  const value = booleanLiteral(unwrap(node.right));
  return value === null ? null : { ref: refs.get(target.text), value };
}

function writesValue(root, refs, ref, value) {
  let found = false;
  visitAll(root, (node) => {
    const write = flagWrite(node, refs);
    if (write && write.ref === ref && write.value === value) found = true;
  });
  return found;
}

function enclosingFunction(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (isFunctionLike(current) || ts.isMethodDeclaration(current)) return current;
  }
  return null;
}

function isFinallyCallback(fn) {
  const call = fn.parent;
  return ts.isCallExpression(call) && call.arguments.includes(fn) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "finally";
}

function isReturnedCleanup(fn, owner) {
  const parent = fn.parent;
  if (ts.isReturnStatement(parent)) return enclosingFunction(parent) === owner;
  return ts.isArrowFunction(owner) && owner.body === fn;
}

function restoresInScope(owner, write, refs) {
  const restore = !write.value;
  let restored = false;
  const visit = (node) => {
    if (restored) return;
    if (node !== owner && (isFunctionLike(node) || ts.isMethodDeclaration(node))) {
      if (node.pos >= write.position && isFinallyCallback(node) && writesValue(node, refs, write.ref, restore)) restored = true;
      else if (isReturnedCleanup(node, owner) && writesValue(node, refs, write.ref, restore)) restored = true;
      return;
    }
    if (ts.isTryStatement(node) && node.finallyBlock && write.position < node.finallyBlock.pos && node.end > write.position && writesValue(node.finallyBlock, refs, write.ref, restore)) {
      restored = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(owner);
  return restored;
}

export function unscopedIntentFlags(fileName, sourceText) {
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const refs = booleanRefs(source);
  if (refs.size === 0) return [];
  const findings = [];
  visitAll(source, (node) => {
    const write = flagWrite(node, refs);
    if (!write || write.value === write.ref.initial) return;
    const owner = enclosingFunction(node);
    if (owner && restoresInScope(owner, { ...write, position: node.getStart(source) }, refs)) return;
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    findings.push({ file: fileName, line: line + 1, ref: write.ref.name });
  });
  return findings;
}

function describe(finding) {
  return `${finding.file}:${finding.line} ${finding.ref} を初期値から変えたまま、同じ関数の finally・.finally・cleanup で戻していない。try/finally で囲むか、真偽値でなく「何についての目印か」（依頼や本文の識別子）を持たせる`;
}

function clientSources() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "apps/*.ts", "apps/*.tsx", "packages/*.ts", "packages/*.tsx"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\0")
    .filter((file) => file !== "" && !file.endsWith(".d.ts"));
}

test("真偽値の useRef の目印は、立てた関数の finally・.finally・cleanup で戻す（stale-intent-flag）", () => {
  const files = clientSources();
  assert.ok(files.some((file) => file.startsWith("apps/client/app/")), "apps/client/app の .ts・.tsx を読めていない");
  const findings = files.flatMap((file) => unscopedIntentFlags(file, readFileSync(new URL(file, repositoryRoot), "utf8")));
  const unreviewed = findings.filter((finding) => !(REVIEWED_DEFERRED_FLAGS[finding.file] ?? []).includes(finding.ref));
  assert.deepEqual(unreviewed.map(describe), []);
  const stale = Object.entries(REVIEWED_DEFERRED_FLAGS).flatMap(([file, names]) => names.filter((name) => !findings.some((finding) => finding.file === file && finding.ref === name)).map((name) => `${file} ${name}`));
  assert.deepEqual(stale, [], "直した目印は REVIEWED_DEFERRED_FLAGS から消す");
});

const refs = (findings) => findings.map((finding) => `${finding.ref}:${finding.line}`);

test("#398 の修正前の形（園切替の目印を立てたまま戻さない）を見つける", () => {
  const before = `function Guard({ onSelectGarden }) {
  const switchingGarden = useRef(false);
  function switchGarden(gardenId) {
    switchingGarden.current = true;
    onSelectGarden(gardenId);
  }
  return null;
}`;
  assert.deepEqual(refs(unscopedIntentFlags("guard.tsx", before)), ["switchingGarden:4"]);
  const after = before.replace("    onSelectGarden(gardenId);\n", "    try { onSelectGarden(gardenId); } finally { switchingGarden.current = false; }\n");
  assert.deepEqual(unscopedIntentFlags("guard.tsx", after), []);
});

test("#375 の修正前の形（finally が別の目印だけ戻し、通知の目印は表示が変わる経路でしか戻らない）を見つける", () => {
  const before = `function Compose({ generation }) {
  const requestPending = useRef(false);
  const revealNotice = useRef(false);
  useFocusOnChange(generation.kind, () => {
    if (!revealNotice.current) return null;
    revealNotice.current = false;
    return document.getElementById("notice");
  });
  async function generate() {
    requestPending.current = true; revealNotice.current = true;
    try { await generation.submit(); }
    finally { requestPending.current = false; }
  }
  return null;
}`;
  assert.deepEqual(refs(unscopedIntentFlags("compose.tsx", before)), ["revealNotice:10"]);
});

test("言い換えた書き方（別名・添字・論理代入・React.useRef・型引数）でも見つける", () => {
  const source = `function View() {
  const busy = React.useRef<boolean>(false);
  const alias = busy;
  const done = useRef(true);
  function start() { alias.current = true; }
  function index() { busy["current"] = true; }
  function logical() { busy.current ||= true; }
  function finish() { (done.current as boolean) = false; }
  function parenthesized() { busy.current = (true); }
  return null;
}`;
  assert.deepEqual(refs(unscopedIntentFlags("view.tsx", source)), ["busy:5", "busy:6", "busy:7", "done:8", "busy:9"]);
});

test("戻す場所が立てた関数の外、または立てる前に終わる finally なら見つける", () => {
  const source = `function View({ load }) {
  const loading = useRef(false);
  useEffect(() => () => { loading.current = false; }, []);
  function start() { loading.current = true; void load(); }
  async function late() {
    try { await load(); } finally { loading.current = false; }
    loading.current = true;
  }
  return null;
}`;
  assert.deepEqual(refs(unscopedIntentFlags("view.tsx", source)), ["loading:4", "loading:7"]);
});

test("try/finally・Promise の .finally・effect の cleanup で戻す形と、初期値へ戻すだけの書き込みは通す", () => {
  const source = `function View({ load }) {
  const gate = useRef(false);
  const more = useRef(false);
  const mounted = useRef(false);
  const lock = useRef(false);
  async function download() {
    if (gate.current) return;
    gate.current = true;
    try { await load(); } finally { gate.current = false; }
  }
  function loadMore() {
    more.current = true;
    void load().finally(() => { more.current = false; });
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function discard() {
    lock.current = true;
    try {
      if (!load()) return;
    } finally {
      lock.current = false;
    }
  }
  function reset() { lock.current = false; }
  return null;
}`;
  assert.deepEqual(unscopedIntentFlags("view.tsx", source), []);
});

test("真偽値でない目印（何についての目印かを持つ ref）は対象にしない", () => {
  const source = `function View() {
  const focusAfter = useRef<{ id: string } | null>(null);
  const copied = useRef<string | null>(null);
  function toggle(id) { focusAfter.current = { id }; copied.current = "body"; }
  return null;
}`;
  assert.deepEqual(unscopedIntentFlags("view.tsx", source), []);
});
