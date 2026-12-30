import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { repositoryFiles } from "../scripts/repository-files.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ROW_VALUE = String.raw`\b(?:session_updated_at|sessionUpdatedAt(?:Ms)?|session[?!]?\.updatedAt(?:Ms)?)\b`;
const EQUALITY = String.raw`[!=]==?(?!=|\s*(?:null\b|undefined\b|["']))`;

const FORBIDDEN = [
  /\bsession"?\s*\.\s*"?updated_at\b(?!"?\s*(?:>(?!=)|AS\s+session_updated_at\b))/giu,
  /\b(?:FROM|JOIN|UPDATE)\s+"?session"?\s+(?:AS\s+)?[a-z_]\w*/gu,
  /\b(?:FROM|UPDATE)\s+"?session\b[^`;()]*?\bWHERE\b[^`;()]*?(?<![\w."])"?updated_at\b(?!"?\s*>(?!=))/gu,
  new RegExp(String.raw`${ROW_VALUE}["'\]!]*\s*${EQUALITY}|[!=]==?\s*[\w$.?!["'\]]*${ROW_VALUE}`, "gu"),
];

function forbiddenUses(fileName, text) {
  return FORBIDDEN.flatMap((pattern) => [...text.matchAll(pattern)])
    .map((match) => `${fileName}:${text.slice(0, match.index + match[0].length).split("\n").length}`);
}

const BAD = {
  "直す前の照合": "`UPDATE guards SET assertion = CASE WHEN EXISTS (SELECT 1 FROM session WHERE session.id = ?1 AND session.updated_at = ?6 AND session.updated_at > ?9) THEN 1 ELSE 0 END`",
  結合の条件: "`UPDATE guards SET assertion = CASE WHEN EXISTS (SELECT 1 FROM session JOIN user ON session.updated_at = ? WHERE user.id = ?) THEN 1 ELSE 0 END`",
  埋め込んだ値: "sql`AND session.updated_at = ${snapshot.updatedAt}`",
  改行: "`AND session.updated_at\n  = ?`",
  逆向き: "`AND ? = session.updated_at`",
  不一致: "`AND session.updated_at <> ?`",
  IS: "`AND session.updated_at IS ?`",
  IN: "`AND session.updated_at IN (?)`",
  "NOT IN": "`AND session.updated_at NOT IN (?)`",
  BETWEEN: "`AND session.updated_at BETWEEN ? AND ?`",
  上下で挟む: "`AND session.updated_at >= ? AND session.updated_at <= ?`",
  括弧: "`AND (session.updated_at) = ?`",
  行の値: "`AND (session.created_at, session.updated_at) = (?, ?)`",
  関数: "`AND COALESCE(session.updated_at, 0) = ?`",
  文字列の連結: "'AND session.updated_at' + ' = ?'",
  引用符: "'AND \"session\".\"updated_at\" = ?'",
  別名: "`SELECT 1 FROM session AS live WHERE live.updated_at = ?`",
  AS_のない別名: "`JOIN session live ON live.updated_at = ?`",
  列名だけ: "`DELETE FROM session WHERE id = ? AND updated_at = ?`",
  引用符つきの列名だけ: "'DELETE FROM \"session\" WHERE \"id\" = ? AND \"updated_at\" = ?'",
  更新の条件: "`UPDATE session SET expires_at = ? WHERE id = ? AND updated_at = ?`",
  読んだ行どうし: "before.session_updated_at !== after.session_updated_at",
  控えとの比較: "snapshot.sessionUpdatedAt === row[\"session_updated_at\"]",
  右側だけ: "known === row[\"session_updated_at\"]",
  添字の右側: "known === rows[0].session_updated_at",
  値があると決めた読み取り: "row.session_updated_at! === known",
  値があると決めた_Session: "row.session!.updatedAtMs === known",
  解決した_Session: "before.session.updatedAtMs !== after.session.updatedAtMs",
};

const GOOD = {
  無操作の期限: "`AND session.created_at = ? AND session.updated_at > ?`",
  引用符つきの期限: "'AND \"session\".\"updated_at\" > ?'",
  埋め込んだ期限: "sql`session.expires_at > ${now} AND session.updated_at > ${now - IDLE}`",
  操作の記録: "`UPDATE session SET updated_at = ? WHERE id = ? AND updated_at > ? AND expires_at > ?`",
  別の表: "`UPDATE drafts SET text = ? WHERE id = ? AND updated_at = ?`",
  別の表と生存の確認: "`UPDATE drafts SET text = ? WHERE EXISTS (SELECT 1 FROM session WHERE session.id = ?) AND updated_at = ?`",
  読み取り: "`SELECT session.updated_at AS session_updated_at FROM session WHERE session.id = ?`",
  期限の判定: "row.session_updated_at <= now - SESSION_IDLE_MS",
  値がない: "row.session_updated_at === null",
  値の種類: "typeof session.updatedAtMs !== \"number\"",
  引用符つきの列名だけの期限: "'SELECT 1 FROM session WHERE \"updated_at\" > ?'",
  生存の確認の中の別の表: "`SELECT 1 FROM session WHERE id = ? AND EXISTS (SELECT 1 FROM drafts WHERE updated_at = ?)`",
  結合の書き方: "`SELECT 1 FROM user JOIN session USING (user_id) RIGHT JOIN member ON member.user_id = user.id`",
  英語の文: "'cannot update session state from session storage'",
};

test("Session の最後の操作の時刻は、読み取りと無操作の期限のほかの使い方を見つける", () => {
  assert.deepEqual(Object.keys(BAD).filter((name) => forbiddenUses("bad.ts", BAD[name]).length === 0), []);
  assert.deepEqual(Object.keys(GOOD).filter((name) => forbiddenUses("good.ts", GOOD[name]).length > 0), []);
});

test("API は、最後の操作の時刻が変わっただけの Session を認可の変更として扱わない", () => {
  const files = repositoryFiles(ROOT, ["apps/api/src"]).filter((file) => file.endsWith(".ts"));
  const contents = files.map((file) => [file, readFileSync(new URL(`../${file}`, import.meta.url), "utf8")]);
  assert.ok(contents.some(([, text]) => text.includes("session.updated_at > ")), "照合の対象が見つからない");
  assert.deepEqual(
    contents.flatMap(([file, text]) => forbiddenUses(file, text)),
    [],
    "session.updated_at は POST /api/auth/session/activity が進める時刻で、権限とは関係がない。一致を求めると、操作しただけの利用者を断る。使えるのは読み取り（AS session_updated_at）と無操作の期限（session.updated_at > ?）だけで、session に別名は付けない",
  );
});
