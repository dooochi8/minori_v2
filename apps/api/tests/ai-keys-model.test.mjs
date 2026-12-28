import assert from "node:assert/strict";
import test from "node:test";

import { FULL_LIMITS, QUICK_LIMITS, createSqlMachine, exploreAiKeyStates } from "./helpers/ai-keys-model.mjs";

test("T-KEY-01 登録・差し替え・確かめ直し・削除・遅れた失敗・暗号化し直し・降格・ログアウト・停止・復旧をどの順に重ねても、実際の SQL は決めた性質を守る", async (t) => {
  const limits = process.env.AI_KEYS_MODEL === "full" ? FULL_LIMITS : QUICK_LIMITS;
  const machine = createSqlMachine();
  const started = performance.now();
  const { violation, path, states, transitions } = await exploreAiKeyStates(machine, { compareWithReference: true, limits });
  t.diagnostic(`${states} 状態・${transitions} 遷移・SQL ${machine.sqlCases} 通り・${Math.round(performance.now() - started)} ms`);
  assert.equal(violation, null, path?.join(" → "));
  assert.ok(states > 10_000, `探索が ${states} 状態で止まった`);
});

const dropCondition = (condition) => (text) => text.replaceAll(condition, "? IS NOT NULL");
const WEAKENED = [
  { name: "確認を始めた時の版を見ない", violation: "始めた後に変わった行へ古い確認の結果を書いた", rewriteSql: dropCondition("state_version = ?") },
  { name: "遅れた失敗をどのキーにも書く", violation: "別の園か別の事業者の行を変えた", rewriteSql: (text) => text.includes("status = 'needs_check', state_version") ? text.replace("WHERE id = ?", "WHERE ? IS NOT NULL") : text },
  { name: "遅れた失敗を園の今のキーに書く", violation: "古いキーの遅れた失敗が今のキーを変えた", rewriteSql: (text) => text.includes("status = 'needs_check', state_version") ? text.replace("WHERE id = ?", "WHERE ? IS NOT NULL AND id LIKE 'key-%'") : text },
  { name: "園長でなくても書ける", violation: "園長でない・ログアウト後・停止中の書き込みが通った", rewriteSql: (text) => text.replaceAll("= 'owner'", "IS NOT NULL") },
  { name: "ログアウトを見ない", violation: "園長でない・ログアウト後・停止中の書き込みが通った", rewriteSql: dropCondition("session.expires_at > ?") },
  { name: "園の停止を見ない", violation: "園長でない・ログアウト後・停止中の書き込みが通った", rewriteSql: (text) => text.replaceAll("IN ('active')", "IS NOT NULL") },
  { name: "暗号化し直しが行を選ばない", violation: "別の行の暗号文が入った", rewriteSql: (text) => text.replace("WHERE id = ? AND key_version = ?", "WHERE ? IS NOT NULL AND id LIKE 'key-%' AND key_version = ?") },
  { name: "無い行の削除を通す", violation: "成功した操作の監査が1件でない", rewriteSql: (text) => text.replace("EXISTS (SELECT 1 FROM organization_ai_credentials\n    WHERE id = ? AND organization_id = ? AND provider = ?)", "(? IS NOT NULL AND ? IS NOT NULL AND ? IS NOT NULL)") },
  { name: "復旧の後に再適用しない", violation: "止めたキーが復旧で使える状態に戻った", reapplyAfterRestore: false },
];

for (const { name, violation, ...weakening } of WEAKENED) {
  test(`T-KEY-01 条件を1つ外した版は探索が見つける：${name}`, async (t) => {
    const found = await exploreAiKeyStates(createSqlMachine(weakening));
    t.diagnostic(`${found.path?.join(" → ")}`);
    assert.equal(found.violation, violation);
  });
}
