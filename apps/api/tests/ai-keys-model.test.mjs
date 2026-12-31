import assert from "node:assert/strict";
import test from "node:test";

import { FULL_LIMITS, QUICK_LIMITS, createSqlMachine, expectedCommit, exploreAiKeyStates, exploreAiKeyUse } from "./helpers/ai-keys-model.mjs";

test("T-KEY-01 登録・差し替え・確かめ直し・削除・受付・遅れた失敗と成功・暗号化し直し・降格・期限切れ・停止・復旧をどの順に重ねても、実際の SQL は決めた性質を守る", async (t) => {
  const limits = process.env.AI_KEYS_MODEL === "full" ? FULL_LIMITS : QUICK_LIMITS;
  const machine = createSqlMachine();
  const started = performance.now();
  const { violation, path, states, transitions } = await exploreAiKeyStates(machine, { compareWithReference: true, limits });
  t.diagnostic(`${states} 状態・${transitions} 遷移・SQL ${machine.sqlCases} 通り・${Math.round(performance.now() - started)} ms`);
  assert.equal(violation, null, path?.join(" → "));
  assert.ok(states > 10_000, `探索が ${states} 状態で止まった`);
});

test("T-KEY-01 別の園や別の事業者の行 ID を渡しても、差し替え・確かめ直し・削除のどれも通らず、どの行も変わらない", async () => {
  const machine = createSqlMachine();
  const world = { row: { id: "key-1", status: "usable", stateVersion: 1, keyVersion: 1, sealedId: "key-1" }, actor: "valid" };
  for (const credentialId of ["bystander-garden", "bystander-provider"]) {
    const expected = { credentialId, stateVersion: 1 };
    for (const operation of [{ type: "register", expected, newId: "key-2", keyVersion: 1 }, { type: "recheck", expected, outcome: "rejected" }, { type: "remove", expected }]) {
      const result = await machine.commit(world, operation);
      assert.equal(result.applied, false, JSON.stringify(operation));
      assert.deepEqual(result, expectedCommit(world, operation));
    }
  }
});

const dropCondition = (condition) => (text) => text.replaceAll(condition, "? IS NOT NULL");
const forFailure = (replacement) => (text) => text.includes("status = 'needs_check', state_version") ? text.replace("WHERE id = ?", replacement) : text;
const forSuccess = (condition, replacement) => (text) => text.includes("SET last_failure_kind = NULL") ? text.replace(condition, replacement) : text;
const dropUsable = (text) => text.replace("AND provider = ? AND status = 'usable'", "AND provider = ?");
const passes = (actor) => `${actor} の書き込みが通った`;
const DIFFERS = "SQL の結果が参照モデルと違う";
const WEAKENED = [
  { name: "確認を始めた時の版を見ない", violation: "始めた後に変わった行へ古い確認の結果を書いた", rewriteSql: dropCondition("state_version = ?") },
  { name: "遅れた失敗をどのキーにも書く", violation: "別の園か別の事業者の行を変えた", rewriteSql: forFailure("WHERE ? IS NOT NULL") },
  { name: "遅れた失敗を園の今のキーに書く", violation: "古いキーの遅れた失敗が今のキーを変えた", rewriteSql: forFailure("WHERE ? IS NOT NULL AND id LIKE 'key-%'") },
  { name: "園長でなくても書ける", violation: passes("demoted"), rewriteSql: (text) => text.replaceAll(") IN (?)", ") IN (?, 'admin', 'member')") },
  { name: "在籍の停止を見ない", violation: passes("suspended_member"), rewriteSql: (text) => text.replaceAll("WHEN state.status = 'active'", "WHEN state.status IS NOT NULL") },
  { name: "アカウントの停止を見ない", violation: passes("suspended_account"), rewriteSql: (text) => text.replaceAll("AND account.status = 'active'", "") },
  { name: "メールの確認を見ない", violation: passes("unverified"), rewriteSql: (text) => text.replaceAll("AND user.email_verified = 1", "") },
  { name: "Session の期限を見ない", violation: passes("expired"), rewriteSql: dropCondition("session.expires_at > ?") },
  { name: "Session の無操作の期限を見ない", violation: passes("idle"), rewriteSql: dropCondition("session.updated_at > ?") },
  { name: "Session の開始からの期限を見ない", violation: passes("too_old"), rewriteSql: dropCondition("session.created_at > ?") },
  { name: "園の停止を見ない", violation: passes("suspended_garden"), rewriteSql: (text) => text.replaceAll("IN ('active')", "IS NOT NULL") },
  { name: "暗号化し直しが行を選ばない", violation: "別の行の暗号文が入った", rewriteSql: (text) => text.replace("WHERE id = ? AND key_version = ?", "WHERE ? IS NOT NULL AND id LIKE 'key-%' AND key_version = ?") },
  { name: "無い行の削除を通す", violation: "成功した操作の監査が1件でない", rewriteSql: (text) => text.replace(/EXISTS \(SELECT 1 FROM organization_ai_credentials\s+WHERE id = \? AND organization_id = \? AND provider = \?\)/u, "(? IS NOT NULL AND ? IS NOT NULL AND ? IS NOT NULL)") },
  { name: "復旧の後に再適用しない", violation: "止めたキーが復旧で使える状態に戻った", reapplyAfterRestore: false },
  { name: "確かめ直しの成功で確かめた日時を進めない", violation: DIFFERS, rewriteSql: (text) => text.replace("MAX(confirmed_at_ms, ?)", "MAX(confirmed_at_ms, ? * 0)") },
  { name: "確かめ直しの成功で最後の失敗を消す", violation: DIFFERS, rewriteSql: (text) => text.replace("SET status = 'usable',", "SET status = 'usable', last_failure_kind = NULL, last_failure_at_ms = NULL,") },
  { name: "支払いの失敗を記録しない", violation: DIFFERS, rewriteSql: (text) => text.replace("SET last_failure_kind = ?, last_failure_at_ms = ? WHERE", "SET iv = iv WHERE ? IS NOT NULL AND ? IS NOT NULL AND") },
  { name: "支払いの失敗で要確認の理由を書き換える", violation: DIFFERS, rewriteSql: (text) => text.replace("SET last_failure_kind = ?, last_failure_at_ms = ? WHERE id = ? AND status = 'usable'", "SET last_failure_kind = ?, last_failure_at_ms = ? WHERE id = ?") },
  { name: "要確認のキーを確かめ直す", violation: DIFFERS, rewriteSql: (text) => text.includes("SET permission_checked_at_ms") ? text.replace("AND status = 'usable'", "") : text },
  { name: "受付で要確認を見ない", violation: "使えないキーの園で受け付けた", rewriteSql: dropUsable },
  { name: "受付で別の園のキーを見る", violation: "使えないキーの園で受け付けた", rewriteSql: (text) => text.replace("organization_id = ? AND provider = ? AND status = 'usable'", "? IS NOT NULL AND provider = ? AND status = 'usable'") },
  { name: "受付で別の事業者のキーを見る", violation: "使えないキーの園で受け付けた", rewriteSql: (text) => text.replace("organization_id = ? AND provider = ? AND status = 'usable'", "organization_id = ? AND ? IS NOT NULL AND status = 'usable'") },
  { name: "成功で要確認の理由を消す", violation: DIFFERS, rewriteSql: forSuccess("AND status = 'usable'", "") },
  { name: "成功で送信中に付いた失敗を消す", violation: DIFFERS, rewriteSql: forSuccess("last_failure_at_ms < ?", "? IS NOT NULL") },
  { name: "成功で別のキーの失敗を消す", violation: "別の園か別の事業者の行を変えた", rewriteSql: forSuccess("WHERE id = ?", "WHERE ? IS NOT NULL") },
  { name: "確かめ直しの時刻を別のキーにも書く", violation: "別の園か別の事業者の行を変えた", rewriteSql: (text) => text.includes("SET permission_checked_at_ms") ? text.replace("WHERE id = ?", "WHERE ? IS NOT NULL") : text },
];

for (const { name, violation, ...weakening } of WEAKENED) {
  test(`T-KEY-01 条件を1つ外した版は探索が見つける：${name}`, async (t) => {
    const found = await exploreAiKeyStates(createSqlMachine(weakening), { compareWithReference: violation === DIFFERS });
    t.diagnostic(`${found.path?.join(" → ")}`);
    assert.equal(found.violation, violation);
  });
}

test("T-KEY-01 失敗・成功・確かめ直しをどの時刻にどの順で重ねても、確かめ直しは間隔を空け、最後に起きた失敗の表示を失わない", async (t) => {
  const { violation, path, states, transitions } = await exploreAiKeyUse();
  t.diagnostic(`${states} 状態・${transitions} 遷移`);
  assert.equal(violation, null, path?.join(" → "));
  assert.ok(states > 900, `探索が ${states} 状態で止まった`);
});

const WEAKENED_USE = [
  { name: "キーの持ち主の確かめ直しで、間隔の記録を消す", violation: "間隔を空けずに確かめ直した", rewriteSql: (text) => text.replace("confirmed_at_ms = MAX(", "permission_checked_at_ms = NULL, confirmed_at_ms = MAX(") },
  { name: "キー無効でも要確認にしない", violation: "使える・要確認が、起きたことと合わない", rewriteSql: (text) => text.replace("status = 'needs_check'", "status = 'usable'") },
  { name: "確かめ直しの間隔を見ない", violation: "間隔を空けずに確かめ直した", rewriteSql: (text) => text.replace("permission_checked_at_ms <= ?", "? IS NOT NULL") },
  { name: "確かめ直しの時刻を残さない", violation: "間隔を空けずに確かめ直した", rewriteSql: (text) => text.replace("SET permission_checked_at_ms = ?", "SET permission_checked_at_ms = NULLIF(?1, ?1)") },
  { name: "一度確かめ直したら二度と確かめない", violation: "間隔が空いたのに確かめ直さない", rewriteSql: (text) => text.replace("permission_checked_at_ms <= ?", "? IS NULL") },
  { name: "要確認のキーも確かめ直す", violation: "要確認のキーを確かめ直した", rewriteSql: (text) => text.includes("SET permission_checked_at_ms") ? text.replace("AND status = 'usable'", "") : text },
  { name: "成功で送信中に付いた失敗も消す", violation: "表示する失敗が、最後に起きた失敗と違う", rewriteSql: forSuccess("last_failure_at_ms < ?", "? IS NOT NULL") },
  { name: "要確認の理由を別の失敗で書き換える", violation: "表示する失敗が、最後に起きた失敗と違う", rewriteSql: (text) => text.replace("last_failure_at_ms = ? WHERE id = ? AND status = 'usable'", "last_failure_at_ms = ? WHERE id = ?") },
];

for (const { name, violation, rewriteSql } of WEAKENED_USE) {
  test(`T-KEY-01 条件を1つ外した版は、使った結果の探索が見つける：${name}`, async (t) => {
    const found = await exploreAiKeyUse({ rewriteSql });
    t.diagnostic(`${found.path?.join(" → ")}`);
    assert.equal(found.violation, violation);
  });
}
