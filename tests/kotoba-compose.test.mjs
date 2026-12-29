import assert from "node:assert/strict";
import test from "node:test";

import { KOTOBA_FIXTURES } from "../packages/contracts/dist/index.js";
import { kotobaCompose } from "../apps/client/dist/types/app/kotoba-compose/definition.js";
import { textComposeRunView } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const [{ draft }] = KOTOBA_FIXTURES;
const completed = { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "kotoba", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(draft) }, artifactIds: [] };
const view = (overrides) => textComposeRunView(kotobaCompose, { kind: "ready", run: { ...completed, ...overrides } });

test("言葉変換の画面：空・拒否・失敗・取消を、下書きができたときと別の文で伝える", () => {
  const ready = view({});
  assert.deepEqual([ready.kind, ready.draft], ["draft", draft]);
  const said = { draft: /下書きを取得しました。/u, empty: /空でした。/u, refused: /生成できませんでした。/u, failed: /失敗しました。/u, cancelled: /取り消されました。/u };
  const messages = { draft: ready.message };
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    const ended = view({ status: "failed", outcome: { kind, code: kind === "cancelled" ? null : "test" }, result: null });
    assert.equal(ended.kind, kind);
    messages[kind] = ended.message;
  }
  for (const [kind, message] of Object.entries(messages)) {
    for (const [other, pattern] of Object.entries(said)) assert.equal(pattern.test(message), other === kind, `${kind}: ${message}`);
  }
});

test("言葉変換の画面：入力欄で、子どもの名前を書かないように案内する", () => {
  assert.match(kotobaCompose.inputs.situation.hint, /子どもの名前は書かないでください。/u);
});
