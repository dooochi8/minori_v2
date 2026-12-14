import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const noticeDirectory = "apps/client/app";
const noticeFile = /^apps\/client\/app\/(?:.+\/)?[^/]+-notice\.tsx$/u;
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}　-〿！-｠]/u;
const skippedDirectories = new Set(["node_modules", "dist", "build", ".react-router"]);

export function isNoticeComponent(file) {
  return noticeFile.test(file);
}

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return node.text;
  if (ts.isJsxText(node)) return node.text.trim();
  return null;
}

export function findNoticeCopyViolations(source, fileName) {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations = [];
  const visit = (node) => {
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
