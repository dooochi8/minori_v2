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
const SIGNED_OUT_INVITATION = /id="invitation-title"/u;

const ABSENT_USER_BRANCH_TAGS = new Set(["SessionEntry", "UnmatchedScreen"]);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
const INEQUALITY = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

function isUserReference(node) {
  return ts.isIdentifier(node) && (node.text === "user" || node.text === "authenticated");
}

function comparesToAbsentUser(left, right) {
  return [left, right].some((side) => ts.isIdentifier(side) && side.text === "user") &&
    [left, right].some((side) => side.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(side) && side.text === "undefined"));
}

function comparesToAuthenticatedKind(left, right) {
  return [left, right].some((side) => ts.isPropertyAccessExpression(side) && /(?:^|\.)state\.kind$/u.test(side.getText())) &&
    [left, right].some((side) => ts.isStringLiteral(side) && side.text === "authenticated");
}

function userAbsencePolarities(condition, negated = false, polarities = new Set()) {
  if (ts.isParenthesizedExpression(condition)) return userAbsencePolarities(condition.expression, negated, polarities);
  if (ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken) {
    return userAbsencePolarities(condition.operand, !negated, polarities);
  }
  if (isUserReference(condition)) polarities.add(negated ? "absent_when_true" : "absent_when_false");
  if (ts.isBinaryExpression(condition)) {
    const operator = condition.operatorToken.kind;
    const equality = EQUALITY.has(operator);
    if ((equality || INEQUALITY.has(operator)) && comparesToAbsentUser(condition.left, condition.right)) {
      polarities.add(equality !== negated ? "absent_when_true" : "absent_when_false");
    } else if ((equality || INEQUALITY.has(operator)) && comparesToAuthenticatedKind(condition.left, condition.right)) {
      polarities.add(equality === negated ? "absent_when_true" : "absent_when_false");
    } else if (operator === ts.SyntaxKind.AmpersandAmpersandToken || operator === ts.SyntaxKind.BarBarToken) {
      userAbsencePolarities(condition.left, negated, polarities);
      userAbsencePolarities(condition.right, negated, polarities);
    }
  }
  return polarities;
}

function branchesOf(node) {
  if (ts.isIfStatement(node)) return { condition: node.expression, whenTrue: node.thenStatement, whenFalse: node.elseStatement };
  if (ts.isConditionalExpression(node)) return { condition: node.condition, whenTrue: node.whenTrue, whenFalse: node.whenFalse };
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && jsxTagNames(node.right).length > 0) {
    return { condition: node.left, whenTrue: node.right, whenFalse: undefined };
  }
  return null;
}

function isSignedOutOnlyCall(node) {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "signedOutOnly";
}

function jsxTagNames(node) {
  const names = [];
  function visit(child) {
    if (isSignedOutOnlyCall(child)) return;
    if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) names.push(child.tagName.getText());
    ts.forEachChild(child, visit);
  }
  if (node) visit(node);
  return names;
}

function insideSignedOutOnly(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (isSignedOutOnlyCall(current)) return true;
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
    const branches = branchesOf(node);
    if (branches) {
      const polarities = userAbsencePolarities(branches.condition);
      const absentBranches = [
        polarities.has("absent_when_true") ? branches.whenTrue : undefined,
        polarities.has("absent_when_false") ? branches.whenFalse : undefined,
      ];
      for (const tag of absentBranches.flatMap(jsxTagNames)) {
        if (!ABSENT_USER_BRANCH_TAGS.has(tag)) report(node, `user が無い側の分岐で <${tag}> を出している`);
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
    assert.match(html, /id="session-title"/u);
  }
});

test("未ログインのときだけ、招待画面はログイン・登録の案内を出す", () => {
  const withToken = renderToStaticMarkup(invitationSessionEntry({ state: { kind: "signed_out" }, refresh: () => undefined }, true));
  assert.match(withToken, SIGNED_OUT_INVITATION);
  assert.match(withToken, /ログイン後に招待を受け入れます/u);
  assert.match(withToken, /href="\/login"/u);
  const withoutToken = renderToStaticMarkup(invitationSessionEntry({ state: { kind: "signed_out" }, refresh: () => undefined }, false));
  assert.match(withoutToken, /招待リンクを確認できません。最新の招待メール/u);
});

test("route は user が無い側の分岐で未ログイン向け画面を出さず、signedOutOnly を経由する", async () => {
  const files = (await readdir(routesDirectory, { recursive: true })).filter((name) => name.endsWith(".tsx"));
  assert.ok(files.length > 0);
  const violations = [];
  for (const name of files) {
    violations.push(...signedOutBranchViolations(name, await readFile(new URL(name, routesDirectory), "utf8")));
  }
  assert.deepEqual(violations, []);
});

test("検出器は user・authenticated・kind の比較による未ログイン画面への分岐を見つける", () => {
  const authenticatedFlag = `
    export default function Route() {
      const authenticated = user !== null;
      if (!authenticated || user === null) return <SignedOutInvitation hasToken />;
      return <AppFrame user={user} />;
    }`;
  assert.deepEqual(signedOutBranchViolations("flag.tsx", authenticatedFlag), [
    "flag.tsx:4 user が無い側の分岐で <SignedOutInvitation> を出している",
    "flag.tsx:4 <SignedOutInvitation> を signedOutOnly の外で出している",
  ]);

  const absentShapes = [
    "if (session.state.kind !== \"authenticated\") return <GuestInvitation />;",
    "return <main>{user === null && <GuestInvitation />}</main>;",
    "if (!user) return <GuestInvitation />;",
    "if (user == null) return <GuestInvitation />;",
    "return user !== null ? <AppFrame user={user} /> : <GuestInvitation />;",
    "if (session.state.kind === \"authenticated\") { return <AppFrame user={user} />; } else { return <GuestInvitation />; }",
  ];
  for (const shape of absentShapes) {
    assert.deepEqual(
      signedOutBranchViolations("shape.tsx", `export default function Route() {\n${shape}\n}`),
      ["shape.tsx:2 user が無い側の分岐で <GuestInvitation> を出している"],
      shape,
    );
  }

  const allowed = `
    export default function Route() {
      if (session.state.kind !== "authenticated" || user === null) return <SessionEntry state={session.state} refresh={session.refresh} />;
      if (session.state.kind !== "authenticated") return signedOutOnly(session, () => <SignedOutInvitation hasToken />);
      if (session.state.kind !== "authenticated") return <UnmatchedScreen page={{ kind: "not_found" }} />;
      return <AppFrame user={user}>{user !== null ? <span>{user.name}</span> : null}</AppFrame>;
    }`;
  assert.deepEqual(signedOutBranchViolations("allowed.tsx", allowed), []);
});
