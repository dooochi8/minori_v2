import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const clientApp = new URL("../apps/client/app/", import.meta.url);
const ABSENT_USER_BRANCH_TAGS = new Set(["SessionEntry", "UnmatchedScreen"]);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
const INEQUALITY = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const ABSENT_WHEN_TRUE = { whenTrue: true, whenFalse: false };
const ABSENT_WHEN_FALSE = { whenTrue: false, whenFalse: true };
const UNKNOWN = { whenTrue: false, whenFalse: false };

function sides(node) {
  return [node.left, node.right];
}

function comparesUserToNull(node) {
  return sides(node).some((side) => ts.isIdentifier(side) && side.text === "user") &&
    sides(node).some((side) => side.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(side) && side.text === "undefined"));
}

function comparesSessionKindToAuthenticated(node) {
  return sides(node).some((side) => ts.isPropertyAccessExpression(side) && /(?:^|\.)state\.kind$/u.test(side.getText())) &&
    sides(node).some((side) => ts.isStringLiteral(side) && side.text === "authenticated");
}

function negate(absence) {
  return { whenTrue: absence.whenFalse, whenFalse: absence.whenTrue };
}

function userAbsence(condition) {
  if (ts.isParenthesizedExpression(condition)) return userAbsence(condition.expression);
  if (ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken) {
    return negate(userAbsence(condition.operand));
  }
  if (ts.isIdentifier(condition) && (condition.text === "user" || condition.text === "authenticated")) return ABSENT_WHEN_FALSE;
  if (!ts.isBinaryExpression(condition)) return UNKNOWN;
  const operator = condition.operatorToken.kind;
  if (EQUALITY.has(operator) || INEQUALITY.has(operator)) {
    const equality = EQUALITY.has(operator);
    if (comparesUserToNull(condition)) return equality ? ABSENT_WHEN_TRUE : ABSENT_WHEN_FALSE;
    if (comparesSessionKindToAuthenticated(condition)) return equality ? ABSENT_WHEN_FALSE : ABSENT_WHEN_TRUE;
    return UNKNOWN;
  }
  const [left, right] = sides(condition).map(userAbsence);
  if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
    return { whenTrue: left.whenTrue || right.whenTrue, whenFalse: left.whenFalse && right.whenFalse };
  }
  if (operator === ts.SyntaxKind.BarBarToken) {
    return { whenTrue: left.whenTrue && right.whenTrue, whenFalse: left.whenFalse || right.whenFalse };
  }
  return UNKNOWN;
}

function isSignedOutOnlyCall(node) {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "signedOutOnly";
}

function jsxTagNames(nodes) {
  const names = [];
  function visit(child) {
    if (isSignedOutOnlyCall(child)) return;
    if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) names.push(child.tagName.getText());
    ts.forEachChild(child, visit);
  }
  for (const node of nodes) if (node) visit(node);
  return names;
}

function alwaysReturns(statement) {
  if (ts.isReturnStatement(statement)) return true;
  return ts.isBlock(statement) && statement.statements.length > 0 && ts.isReturnStatement(statement.statements.at(-1));
}

function statementsAfter(statement) {
  const list = ts.isBlock(statement.parent) || ts.isSourceFile(statement.parent) ? statement.parent.statements : [];
  return list.slice(list.indexOf(statement) + 1);
}

function branchesOf(node) {
  if (ts.isIfStatement(node)) {
    const whenFalse = node.elseStatement ? [node.elseStatement] : alwaysReturns(node.thenStatement) ? statementsAfter(node) : [];
    return { condition: node.expression, whenTrue: [node.thenStatement], whenFalse };
  }
  if (ts.isConditionalExpression(node)) return { condition: node.condition, whenTrue: [node.whenTrue], whenFalse: [node.whenFalse] };
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && jsxTagNames([node.right]).length > 0) {
    return { condition: node.left, whenTrue: [node.right], whenFalse: [] };
  }
  return null;
}

function insideSignedOutOnly(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (isSignedOutOnlyCall(current)) return true;
  }
  return false;
}

function signedOutBranchViolations(fileName, sourceText, { checkBranches }) {
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations = new Set();
  function report(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.add(`${fileName}:${line + 1} ${message}`);
  }
  function visit(node) {
    const branches = checkBranches ? branchesOf(node) : null;
    if (branches) {
      const absence = userAbsence(branches.condition);
      const absentSide = [...(absence.whenTrue ? branches.whenTrue : []), ...(absence.whenFalse ? branches.whenFalse : [])];
      for (const tag of jsxTagNames(absentSide)) {
        if (!ABSENT_USER_BRANCH_TAGS.has(tag)) report(node, `user が無い側で <${tag}> を出している。SessionEntry か signedOutOnly に渡す`);
      }
    }
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText().startsWith("SignedOut") && !insideSignedOutOnly(node)) {
      report(node, `<${node.tagName.getText()}> を signedOutOnly の外で出している`);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...violations];
}

const routeViolations = (fileName, sourceText) => signedOutBranchViolations(fileName, sourceText, { checkBranches: true });

test("route は user が無い側の分岐で SessionEntry 以外の画面を出さず、未ログイン向け画面は signedOutOnly を経由する", async () => {
  const files = (await readdir(clientApp, { recursive: true })).filter((name) => name.endsWith(".tsx"));
  assert.ok(files.some((name) => name.startsWith("routes/")));
  const violations = [];
  for (const name of files) {
    const sourceText = await readFile(new URL(name, clientApp), "utf8");
    violations.push(...signedOutBranchViolations(name, sourceText, { checkBranches: name.startsWith("routes/") }));
  }
  assert.deepEqual(violations, []);
});

test("検出器は user・authenticated・state.kind による未ログイン画面への分岐を見つける", () => {
  const authenticatedFlag = `export default function Route() {
      if (!authenticated || user === null) return <SignedOutInvitation hasToken />;
      return <AppFrame user={user} />;
    }`;
  assert.deepEqual(routeViolations("flag.tsx", authenticatedFlag), [
    "flag.tsx:2 user が無い側で <SignedOutInvitation> を出している。SessionEntry か signedOutOnly に渡す",
    "flag.tsx:2 <SignedOutInvitation> を signedOutOnly の外で出している",
  ]);

  const absentShapes = [
    "if (session.state.kind !== \"authenticated\") return <GuestInvitation />;",
    "return <main>{user === null && <GuestInvitation />}</main>;",
    "if (!user) return <GuestInvitation />;",
    "if (user == null) return <GuestInvitation />;",
    "return user !== null ? <AppFrame user={user} /> : <GuestInvitation />;",
    "if (session.state.kind === \"authenticated\") { return <AppFrame user={user} />; } else { return <GuestInvitation />; }",
    "if (user !== null) return <AppFrame user={user} />;\nreturn <GuestInvitation />;",
    "if (session.state.kind === \"authenticated\") { return <AppFrame user={user} />; }\nreturn <GuestInvitation />;",
  ];
  for (const shape of absentShapes) {
    const violations = routeViolations("shape.tsx", `export default function Route() {\n${shape}\n}`);
    assert.equal(violations.length, 1, shape);
    assert.match(violations[0], /^shape\.tsx:2 user が無い側で <GuestInvitation> を出している/u, shape);
  }
});

test("検出器は user と関係のない条件や、user がある側の表示を違反にしない", () => {
  const allowed = `export default function Route() {
      if (session.state.kind !== "authenticated" || user === null) return <SessionEntry state={session.state} refresh={session.refresh} />;
      if (session.state.kind !== "authenticated") return signedOutOnly(session, (state) => <SignedOutInvitation session={state} hasToken />);
      if (session.state.kind !== "authenticated") return <UnmatchedScreen page={{ kind: "not_found" }} />;
      if (user === null || loading) return <Spinner />;
      const panel = user !== null && isOwner ? <AdminPanel /> : <p>権限がありません</p>;
      return <AppFrame user={user}>{user !== null ? <span>{user.name}</span> : null}{panel}</AppFrame>;
    }`;
  assert.deepEqual(routeViolations("allowed.tsx", allowed), []);
});

test("routes の外でも、未ログイン向け画面を signedOutOnly の外で出すと違反にする", () => {
  const component = `export function Entry({ state }) {
      return state.kind === "signed_out" ? <SignedOutInvitation session={state} hasToken /> : null;
    }`;
  assert.deepEqual(signedOutBranchViolations("invitations/entry.tsx", component, { checkBranches: false }), [
    "invitations/entry.tsx:2 <SignedOutInvitation> を signedOutOnly の外で出している",
  ]);
});
