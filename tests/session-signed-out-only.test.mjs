import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire, register } from "node:module";
import test from "node:test";
import ts from "typescript";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { invitationSessionEntry } = await import("../apps/client/dist/types/app/routes/invitation.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const routesDirectory = new URL("../apps/client/app/routes/", import.meta.url);
const SIGNED_OUT_INVITATION = /招待が<\/span><span[^>]*>あります|ログイン後に招待を受け入れます/u;

function isUserNullCheck(node) {
  return ts.isBinaryExpression(node) &&
    [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind) &&
    [node.left, node.right].some((side) => ts.isIdentifier(side) && side.text === "user") &&
    [node.left, node.right].some((side) => side.kind === ts.SyntaxKind.NullKeyword);
}

function guardsOnUserPresence(condition) {
  let found = false;
  function visit(node) {
    if (isUserNullCheck(node) || (ts.isIdentifier(node) && node.text === "authenticated")) found = true;
    else ts.forEachChild(node, visit);
  }
  visit(condition);
  return found;
}

function jsxTagNames(node) {
  const names = [];
  function visit(child) {
    if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) names.push(child.tagName.getText());
    ts.forEachChild(child, visit);
  }
  if (node) visit(node);
  return names;
}

function insideSignedOutOnly(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isCallExpression(current) && ts.isIdentifier(current.expression) && current.expression.text === "signedOutOnly") return true;
  }
  return false;
}

function signedOutBranchViolations(fileName, sourceText) {
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations = [];
  function report(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${fileName}:${line + 1} ${message}`);
  }
  function visit(node) {
    const branches = ts.isIfStatement(node)
      ? [node.expression, node.thenStatement, node.elseStatement]
      : ts.isConditionalExpression(node) ? [node.condition, node.whenTrue, node.whenFalse] : null;
    if (branches && guardsOnUserPresence(branches[0])) {
      for (const tag of branches.slice(1).flatMap(jsxTagNames)) {
        if (tag !== "SessionEntry") report(node, `user の有無で <${tag}> へ分岐している`);
      }
    }
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText().startsWith("SignedOut") && !insideSignedOutOnly(node)) {
      report(node, `<${node.tagName.getText()}> を signedOutOnly の外で出している`);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return violations;
}

const unauthenticatedStates = [
  { kind: "restoring" },
  { kind: "error", message: "ログイン状態を確認できませんでした。" },
  { kind: "cleanup_failed", message: "端末の下書きを確認できませんでした。" },
  { kind: "consent_required" },
];

test("Session の確認が終わっていない・失敗した・同意待ちのとき、招待画面は未ログイン向けの案内を出さない", () => {
  for (const state of unauthenticatedStates) {
    for (const hasToken of [true, false]) {
      const html = renderToStaticMarkup(invitationSessionEntry({ state, refresh: () => undefined }, hasToken));
      assert.doesNotMatch(html, SIGNED_OUT_INVITATION, `${state.kind} で未ログイン向けの案内が出た`);
      assert.doesNotMatch(html, /招待リンクを確認できません。最新の招待メール/u, `${state.kind} で未ログイン向けの案内が出た`);
    }
  }
});

test("Session の確認失敗では、再確認できる SessionEntry の表示を出す", () => {
  for (const kind of ["error", "cleanup_failed"]) {
    const state = unauthenticatedStates.find((candidate) => candidate.kind === kind);
    const html = renderToStaticMarkup(invitationSessionEntry({ state, refresh: () => undefined }, true));
    assert.match(html, new RegExp(state.message, "u"));
    assert.match(html, /もう一度確認する/u);
  }
});

test("未ログインのときだけ、招待画面はログイン・登録の案内を出す", () => {
  const withToken = renderToStaticMarkup(invitationSessionEntry({ state: { kind: "signed_out" }, refresh: () => undefined }, true));
  assert.match(withToken, SIGNED_OUT_INVITATION);
  assert.match(withToken, /href="\/login"/u);
  const withoutToken = renderToStaticMarkup(invitationSessionEntry({ state: { kind: "signed_out" }, refresh: () => undefined }, false));
  assert.match(withoutToken, /招待リンクを確認できません。最新の招待メール/u);
});

test("route は user の有無で未ログイン向け画面へ分岐せず、signedOutOnly を経由する", async () => {
  const files = (await readdir(routesDirectory)).filter((name) => name.endsWith(".tsx"));
  assert.ok(files.length > 0);
  const violations = [];
  for (const name of files) {
    violations.push(...signedOutBranchViolations(name, await readFile(new URL(name, routesDirectory), "utf8")));
  }
  assert.deepEqual(violations, []);
});

test("検出器は user !== null や !authenticated による未ログイン画面への分岐を見つける", () => {
  const authenticatedFlag = `
    export default function Route() {
      const user = session.state.kind === "authenticated" ? session.state.session.user : null;
      const authenticated = user !== null;
      if (!authenticated || user === null) return <SignedOutInvitation hasToken />;
      return <AppFrame user={user} />;
    }`;
  assert.equal(signedOutBranchViolations("flag.tsx", authenticatedFlag).length, 2);

  const ternaryOnUser = `
    export default function Route() {
      return user !== null ? <AppFrame user={user} /> : <GuestLanding />;
    }`;
  assert.deepEqual(signedOutBranchViolations("ternary.tsx", ternaryOnUser), [
    "ternary.tsx:3 user の有無で <AppFrame> へ分岐している",
    "ternary.tsx:3 user の有無で <GuestLanding> へ分岐している",
  ]);

  const gatedByKind = `
    export default function Route() {
      if (session.state.kind !== "authenticated" || user === null) return <SessionEntry state={session.state} refresh={session.refresh} />;
      if (session.state.kind !== "authenticated") return signedOutOnly(session, () => <SignedOutInvitation hasToken />);
      return <AppFrame user={user} />;
    }`;
  assert.deepEqual(signedOutBranchViolations("gated.tsx", gatedByKind), []);
});
