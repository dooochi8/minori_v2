import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const noticeDirectory = "apps/client/app";
const noticeFile = /^apps\/client\/app\/(?:.+\/)?[^/]+-notice\.tsx$/u;
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}　-〿ー！-｠]/u;
const characterReference = /&#(?:x([0-9a-f]+)|(\d+));/giu;
const skippedDirectories = new Set(["node_modules", "dist", "build", ".react-router"]);

export function isNoticeComponent(file) {
  return noticeFile.test(file);
}

function decodeCharacterReferences(text) {
  return text.replace(characterReference, (_, hex, decimal) => String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number(decimal)));
}

function literalText(node) {
  if (ts.isJsxText(node)) return decodeCharacterReferences(node.text.trim());
  if (ts.isStringLiteral(node)) return ts.isJsxAttribute(node.parent) ? decodeCharacterReferences(node.text) : node.text;
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return node.text;
  if (ts.isRegularExpressionLiteral(node)) return node.text;
  return null;
}

function bringsValuesFromNonCopyModule(node, specifier) {
  if (!specifier.startsWith(".") || specifier.endsWith(".css") || path.posix.basename(specifier) === "copy") return false;
  const clause = node.importClause;
  if (clause === undefined || clause.isTypeOnly) return false;
  if (clause.name !== undefined) return true;
  const bindings = clause.namedBindings;
  if (bindings === undefined) return false;
  return ts.isNamespaceImport(bindings) || bindings.elements.some((element) => !element.isTypeOnly);
}

export function findNoticeCopyViolations(source, fileName) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const specifier = node.moduleSpecifier.text;
      if (bringsValuesFromNonCopyModule(node, specifier)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        violations.push({ file: fileName, line: line + 1, text: specifier });
      }
      return;
    }
    if (ts.isLiteralTypeNode(node)) return;
    const text = literalText(node);
    if (text !== null && japanese.test(text)) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      violations.push({ file: fileName, line: line + 1, text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

function walk(root, relative) {
  return readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) return skippedDirectories.has(entry.name) ? [] : walk(root, child);
    return entry.isFile() && isNoticeComponent(child) ? [child] : [];
  });
}

export function noticeComponentFiles(root) {
  return walk(root, noticeDirectory).sort().map((file) => ({ path: file, source: readFileSync(path.join(root, file), "utf8") }));
}
