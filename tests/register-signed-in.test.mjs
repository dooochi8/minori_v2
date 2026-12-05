import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { registerPanelFor } from "../apps/client/app/register-panel.ts";

const register = await readFile(new URL("../apps/client/app/routes/register.tsx", import.meta.url), "utf8");

const session = {
  user: { id: "user-1", name: "みのり先生", email: "minori@example.com" },
};

test("ログイン状態の確認中は、登録フォームを出さずに確認中を示す", () => {
  assert.deepEqual(registerPanelFor({ kind: "restoring" }), { kind: "checking" });
});

test("ログイン済みなら、お名前とメールアドレスを添えてログイン中の案内にする", () => {
  assert.deepEqual(registerPanelFor({ kind: "authenticated", session }), {
    kind: "signed_in",
    account: { name: "みのり先生", email: "minori@example.com" },
  });
});

test("同意待ちのSessionもログイン中として扱い、お名前は出さない", () => {
  assert.deepEqual(registerPanelFor({ kind: "consent_required" }), { kind: "signed_in", account: null });
});

test("未ログイン・確認の失敗では、これまでどおり登録フォームを出す", () => {
  for (const state of [
    { kind: "signed_out" },
    { kind: "error", message: "Sessionを確認できませんでした。" },
    { kind: "cleanup_failed", message: "端末の下書きを消せませんでした。" },
  ]) {
    assert.deepEqual(registerPanelFor(state), { kind: "form" });
  }
});

test("ログイン中の案内は、ホームへのリンクを主操作にし、ログアウトはログイン画面へ案内する", () => {
  const panel = register.slice(register.indexOf("function SignedInPanel"), register.indexOf("export default function Register"));
  const home = panel.indexOf('<a className="primary-link" href="/">ホームへ進む</a>');
  const logout = panel.indexOf('<a href="/login">ログイン画面</a>でログアウトしてから登録してください。');
  assert.ok(home >= 0);
  assert.ok(logout > home);
  assert.match(panel, /<p className="step-label">ログイン中<\/p>/u);
  assert.match(panel, /account === null \? "ログイン中です" : `\$\{account\.name\}さん`/u);
  assert.doesNotMatch(panel, /<form/u);
});
