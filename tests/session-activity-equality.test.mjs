import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

import { repositoryFiles } from "../scripts/repository-files.mjs";
import { COMPARISON_OPERATORS, isTextLiteral, lineOf, memberName, parseSource, walk, withoutTransparentWrappers } from "../scripts/typescript-ast.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EQUALITY = String.raw`(?:(?<![<>])=|<>|!=|\bIS\b|\bIN\b)`;
const NOT_AN_ALIAS = new Set(["on", "where", "join", "left", "inner", "cross", "natural", "order", "group", "limit", "set", "union"]);
const ACTIVITY_NAME = /^session_?updated_?at(?:_?ms)?$/iu;

function sqlTextOf(node) {
  if (isTextLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `?${span.literal.text}`).join("");
  return null;
}

function comparesActivityInSql(text) {
  const sql = text.replaceAll('"', "");
  const aliases = [...sql.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+session\s+(?:AS\s+)?(\w+)/giu)].map(([, alias]) => alias).filter((alias) => !NOT_AN_ALIAS.has(alias.toLowerCase()));
  const qualified = String.raw`\b(?:${["session", ...aliases].join("|")})\s*\.\s*updated_at\b`;
  const columns = [qualified];
  if (/\b(?:FROM|JOIN|UPDATE)\s+session\b/iu.test(sql)) columns.push(String.raw`(?<![\w.])updated_at\b`);
  const conditions = sql.replace(/\bSET\b[\s\S]*?(?=\bWHERE\b|$)/giu, "");
  return columns.some((column) => new RegExp(String.raw`${column}\s*${EQUALITY}|${EQUALITY}\s*${column}`, "iu").test(conditions));
}

function namesActivity(expression) {
  const operand = withoutTransparentWrappers(expression);
  return ACTIVITY_NAME.test(ts.isIdentifier(operand) ? operand.text : memberName(operand) ?? "");
}

function activityEqualities(fileName, sourceText) {
  const source = parseSource(fileName, sourceText);
  const found = [];
  walk(source, (node) => {
    const sql = sqlTextOf(node);
    const compared = sql === null
      ? ts.isBinaryExpression(node) && COMPARISON_OPERATORS.has(node.operatorToken.kind) && [node.left, node.right].some(namesActivity)
      : comparesActivityInSql(sql);
    if (compared) found.push(`${fileName}:${lineOf(source, node)}`);
  });
  return found;
}

const BAD = {
  "直す前の照合": "const guard = `SELECT 1 FROM session WHERE session.id = ?1 AND session.updated_at = ?6 AND session.updated_at > ?9`;",
  "断片だけの照合": "const part = `AND session.expires_at = ? AND session.updated_at = ?`;",
  埋め込んだ値: "const part = sql`AND session.updated_at = ${snapshot.updatedAt}`;",
  改行: "const part = `AND session.updated_at\n  = ?`;",
  逆向き: "const part = `AND ? = session.updated_at`;",
  不一致: "const part = `AND session.updated_at <> ?`;",
  IS: "const part = `AND session.updated_at IS ?`;",
  IN: "const part = `AND session.updated_at IN (?)`;",
  引用符: "const part = 'AND \"session\".\"updated_at\" = ?';",
  別名: "const part = `SELECT 1 FROM session AS live JOIN user ON user.id = live.user_id WHERE live.updated_at = ?`;",
  列名だけ: "const part = `DELETE FROM session WHERE id = ? AND updated_at = ?`;",
  更新の条件: "const part = `UPDATE session SET expires_at = ? WHERE id = ? AND updated_at = ?`;",
  読んだ行どうし: "const changed = before.session_updated_at !== after.session_updated_at;",
  控えとの比較: "const same = snapshot.sessionUpdatedAt === row[\"session_updated_at\"];",
};

const GOOD = {
  無操作の期限: "const part = `AND session.created_at = ? AND session.updated_at > ?`;",
  埋め込んだ期限: "const part = sql`session.expires_at > ${now} AND session.updated_at > ${now - IDLE}`;",
  操作の記録: "const update = `UPDATE session SET updated_at = ? WHERE id = ? AND updated_at > ? AND expires_at > ?`;",
  別の表: "const part = `UPDATE drafts SET text = ? WHERE id = ? AND updated_at = ?`;",
  読み取り: "const read = `SELECT session.updated_at AS session_updated_at FROM session WHERE session.id = ?`;",
  期限の判定: "const idle = row.session_updated_at <= now - SESSION_IDLE_MS;",
};

test("Session の最後の操作の時刻との一致を求める書き方を見つける", () => {
  assert.deepEqual(Object.keys(BAD).filter((name) => activityEqualities("bad.ts", BAD[name]).length === 0), []);
  assert.deepEqual(Object.keys(GOOD).filter((name) => activityEqualities("good.ts", GOOD[name]).length > 0), []);
});

test("API は、最後の操作の時刻が変わっただけの Session を認可の変更として扱わない", () => {
  const files = repositoryFiles(ROOT, ["apps/api/src"]).filter((file) => file.endsWith(".ts"));
  const contents = files.map((file) => [file, readFileSync(new URL(`../${file}`, import.meta.url), "utf8")]);
  assert.ok(contents.some(([, text]) => text.includes("session.updated_at > ")), "照合の対象が見つからない");
  assert.deepEqual(
    contents.flatMap(([file, text]) => activityEqualities(file, text)),
    [],
    "session.updated_at は POST /api/auth/session/activity が進める時刻で、権限とは関係がない。一致を求めると、操作しただけの利用者を 409 で断る。無操作の期限（session.updated_at > ?）だけを見る",
  );
});
