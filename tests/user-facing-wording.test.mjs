import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const INTERNAL_TERM = /(?<![A-Za-z_])(Session|Token|Role|Run ?ID|owner|admin|member)(?![A-Za-z_])/giu;
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const RAW_ROLE_NAME = /^role$|Role$/u;

const repository = fileURLToPath(new URL("..", import.meta.url));
const clientApp = join(repository, "apps/client/app");

function tailName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

function embedsRawRole(expression) {
  const name = expression ? tailName(expression) : null;
  return name !== null && RAW_ROLE_NAME.test(name);
}

function templateTexts(node) {
  return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
}

function isTextNode(node) {
  return ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function isModuleSpecifier(node) {
  return ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent);
}

function isJsxChild(jsxExpression) {
  const element = jsxExpression.parent;
  return ts.isJsxElement(element) || ts.isJsxFragment(element);
}

const ROLE_KEYS = new Set(["owner", "admin", "member"]);
const ASCII_ONLY = /^[\x20-\x7e]*$/u;

function propertyKey(property) {
  if (!ts.isPropertyAssignment(property)) return null;
  const { name } = property;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function isAsciiRoleTable(node) {
  if (node.properties.length < 2) return false;
  return node.properties.every((property) => {
    const key = propertyKey(property);
    return key !== null && ROLE_KEYS.has(key) && ts.isStringLiteralLike(property.initializer) && ASCII_ONLY.test(property.initializer.text);
  });
}

function findWordingProblems(sourceText, fileName = "sample.tsx") {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind);
  const problems = [];
  const checkText = (text) => {
    if (!JAPANESE.test(text)) return;
    for (const match of text.matchAll(INTERNAL_TERM)) problems.push(match[1]);
  };
  const visit = (node) => {
    if (isTextNode(node) && !isModuleSpecifier(node)) checkText(node.text);
    if (ts.isTemplateExpression(node)) {
      const texts = templateTexts(node);
      texts.forEach(checkText);
      if (texts.some((text) => JAPANESE.test(text)) && node.templateSpans.some((span) => embedsRawRole(span.expression))) {
        problems.push("役割の保存値");
      }
    }
    if (ts.isJsxExpression(node) && embedsRawRole(node.expression) && isJsxChild(node)) problems.push("役割の保存値");
    if (ts.isObjectLiteralExpression(node) && isAsciiRoleTable(node)) problems.push("役割の英字の表示表");
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "+types" ? [] : sourceFiles(path);
    return /\.(?:ts|tsx)$/u.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  }));
  return nested.flat();
}

test("日本語の文言に混ざった内部用語を見つけ、コードの識別子は見逃す", () => {
  assert.deepEqual(findWordingProblems('const m = { message: "Sessionの有効期限が切れました。" };'), ["Session"]);
  assert.deepEqual(findWordingProblems("const a = <span>付与するRole</span>;"), ["Role"]);
  assert.deepEqual(findWordingProblems('const v = "owner・admin限定";'), ["owner", "admin"]);
  assert.deepEqual(findWordingProblems("const a = <p>生成後はRun IDから保存結果を再取得できます。</p>;"), ["Run ID"]);
  assert.deepEqual(findWordingProblems('const t = "ログイン(Session)";'), ["Session"]);
  assert.deepEqual(findWordingProblems("const t = `SESSION, ログイン`;"), ["SESSION"]);
  assert.deepEqual(findWordingProblems('const a = <span title="ownerの変更">園</span>;'), ["owner"]);
  assert.deepEqual(findWordingProblems("const a = <p>\n  ログインの状態は\n  Sessionで保持します\n</p>;"), ["Session"]);
  assert.deepEqual(findWordingProblems("const a = <span>{member.name}さんの役割</span>;"), []);
  assert.deepEqual(findWordingProblems('const [role, setRole] = useState<InvitationRole>("member");'), []);
  assert.deepEqual(findWordingProblems('const a = <option value="member">{ROLE_LABELS.member}</option>;'), []);
  assert.deepEqual(findWordingProblems('import { ROLE_LABELS } from "../role-labels";'), []);
  assert.deepEqual(findWordingProblems("const a = <p>ログインの有効期限が切れました。</p>;"), []);
});

test("役割の保存値をそのまま文言に埋め込む箇所を見つけ、表示名を通した値やキーは見逃す", () => {
  assert.deepEqual(findWordingProblems("const a = <span>{targetGarden.role} · 現在の所属を確認済み</span>;"), ["役割の保存値"]);
  assert.deepEqual(findWordingProblems("const m = `自分を${nextRole}に降格しますか？`;"), ["役割の保存値"]);
  assert.deepEqual(findWordingProblems("const a = <span title={`${garden.role}として表示`} />;"), ["役割の保存値"]);
  assert.deepEqual(findWordingProblems("const a = <span>{ROLE_LABELS[targetGarden.role]} · 確認済み</span>;"), []);
  assert.deepEqual(findWordingProblems("const m = `自分を${ROLE_LABELS[nextRole]}に降格しますか？`;"), []);
  assert.deepEqual(findWordingProblems("const key = `create:${email}:${role}`;"), []);
  assert.deepEqual(findWordingProblems("const a = <option key={role} value={role}>{ROLE_LABELS[role]}</option>;"), []);
  assert.deepEqual(findWordingProblems("const a = <p><span>表示中の園</span><span>{garden.role}</span></p>;"), ["役割の保存値"]);
  assert.deepEqual(findWordingProblems("const a = <>{nextRole}</>;"), ["役割の保存値"]);
  assert.deepEqual(findWordingProblems('const L = { owner: "owner", admin: "admin", member: "member" };'), ["役割の英字の表示表"]);
  assert.deepEqual(findWordingProblems('const L = { owner: "Owner", "member": "Member" };'), ["役割の英字の表示表"]);
  assert.deepEqual(findWordingProblems('const L = { owner: "園長（管理者）", admin: "副管理者", member: "職員" };'), []);
  assert.deepEqual(findWordingProblems('const q = { owner: "owner", name: "x" };'), []);
});

test("クライアントの画面文言に Session・Token・Role・Run ID・owner・admin・member と役割の保存値を出さない", async () => {
  const files = await sourceFiles(clientApp);
  const findings = [];
  for (const file of files) {
    const problems = findWordingProblems(await readFile(file, "utf8"), file);
    if (problems.length > 0) findings.push(`${relative(repository, file)} ${problems.join(",")}`);
  }
  assert.deepEqual(findings, []);
});
