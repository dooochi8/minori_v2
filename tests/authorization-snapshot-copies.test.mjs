import assert from "node:assert/strict";
import test from "node:test";

import { patternUses, patternUsesInApi } from "./helpers/api-source-patterns.mjs";

const SHARED_PART = "apps/api/src/domain/tenancy/authorization-snapshot.ts";

const FORBIDDEN = [
  /\bsession"?\s*\.\s*"?(expires_at|created_at)\b(?!"?\s*(?:>|AS\s+session_\1\b))/giu,
  /\b(?:FROM|JOIN|UPDATE)\s+"?session\b[^`;()]*?\bWHERE\b[^`;()]*?(?<![\w."])"?(?:expires_at|created_at)\b(?!"?\s*>)/giu,
];

const BAD = {
  番号つきの値: "`SELECT 1 FROM session WHERE session.id = ?1 AND session.expires_at = ?3`",
  番号のない値: "`AND session.expires_at > ? AND session.created_at = ?`",
  埋め込んだ値: "sql`AND session.created_at = ${snapshot.sessionCreatedAt}`",
  改行: "`AND session.expires_at\n  = ?`",
  逆向き: "`AND ? = session.expires_at`",
  IS: "`AND session.created_at IS ?`",
  IN: "`AND session.created_at IN (?)`",
  上下で挟む: "`AND session.created_at >= ? AND session.created_at <= ?`",
  行の値: "`AND (session.expires_at, session.created_at) = (?, ?)`",
  引用符: "'AND \"session\".\"expires_at\" = ?'",
  列名だけ: "`DELETE FROM session WHERE id = ? AND expires_at = ?`",
  小文字の列名だけ: "`select 1 from session where id = ? and created_at = ?`",
  結合した列名だけ: "`SELECT 1 FROM user JOIN session ON session.user_id = user.id WHERE expires_at = ?`",
};

const GOOD = {
  期限: "`AND session.expires_at > ? AND session.created_at > ?`",
  埋め込んだ期限: "sql`session.expires_at > ${now}`",
  読み取り: "`SELECT session.expires_at AS session_expires_at, session.created_at AS session_created_at FROM session`",
  時刻の更新: "\"UPDATE session SET created_at = ?, expires_at = ? WHERE token = ? AND user_id = ?\"",
  別の表: "`UPDATE ai_dispatch_outbox SET status = 'pending' WHERE lease_expires_at = ?`",
  表名つきの再認証の時刻: "`AND session.created_at >= ?`",
  再認証の時刻: "`EXISTS (SELECT 1 FROM session WHERE id = ?6 AND user_id = ?1 AND created_at >= ?7)`",
};

test("読んだときの Session と同じかを確かめる SQL を見つける", () => {
  assert.deepEqual(Object.keys(BAD).filter((name) => patternUses(FORBIDDEN, "bad.ts", BAD[name]).length === 0), []);
  assert.deepEqual(Object.keys(GOOD).filter((name) => patternUses(FORBIDDEN, "good.ts", GOOD[name]).length > 0), []);
});

test("認可の照合の SQL は、共通の部品の1か所だけに書く", () => {
  const found = patternUsesInApi(FORBIDDEN);
  assert.ok(found.some((use) => use.startsWith(`${SHARED_PART}:`)), "共通の部品の照合が見つからない");
  assert.deepEqual(
    found.filter((use) => !use.startsWith(`${SHARED_PART}:`)),
    [],
    `Session の期限と開始時刻の一致を SQL に書くのは ${SHARED_PART} だけ。写しを作ると、断る条件を変えたときに直し漏れる。書き込みの直前の照合には authorizationIsUnchanged（園に所属しているか）か sessionIsUnchanged（Session だけ）を使う。期限切れの掃除や並べ替えのように一致を求めない使い方で止まったら、GOOD に例を足して見分け方を直す`,
  );
});
