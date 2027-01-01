import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import test from "node:test";

import { ASOBI_FIXTURES, DENWA_FIXTURES, HATTATSU_FIXTURES, HIYARI_FIXTURES, KOTOBA_FIXTURES, OTAYORI_FIXTURES, SEISAKU_FIXTURES, TEXT_FEATURE_IDS } from "../packages/contracts/dist/index.js";
import { textComposeRunView } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const APP = new URL("../apps/client/dist/types/app/", import.meta.url);
const files = (await readdir(APP, { recursive: true })).filter((path) => path.endsWith("-compose/definition.js"));
const definitions = (await Promise.all(files.map(async (path) => Object.values(await import(new URL(path, APP)))))).flat().filter((exported) => typeof exported === "object" && "parseOutput" in exported);
const FIXTURES = { seisaku: SEISAKU_FIXTURES, kotoba: KOTOBA_FIXTURES, otayori: OTAYORI_FIXTURES, denwa: DENWA_FIXTURES, hiyari: HIYARI_FIXTURES, asobi: ASOBI_FIXTURES, hattatsu: HATTATSU_FIXTURES };
const SAID = { draft: /下書きを取得しました。/u, empty: /空でした。/u, refused: /生成できませんでした。/u, failed: /失敗しました。/u, cancelled: /取り消されました。/u };

test("共通の作成画面を使う文章の App の定義を、1つずつ見つける", () => {
  assert.deepEqual(definitions.map(({ featureId }) => featureId).sort(), TEXT_FEATURE_IDS.filter((id) => !["mail", "youroku", "geki", "ehon"].includes(id)).sort());
});

for (const definition of definitions) {
  const { featureId } = definition;
  test(`${featureId} の作成画面：空・拒否・失敗・取消を、下書きができたときと別の文で伝える`, () => {
    const [{ draft }] = FIXTURES[featureId];
    const completed = { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId, status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(draft) }, artifactIds: [] };
    const view = (overrides) => textComposeRunView(definition, { kind: "ready", run: { ...completed, ...overrides } });
    const ready = view({});
    assert.deepEqual([ready.kind, ready.draft], ["draft", draft]);
    const messages = { draft: ready.message };
    for (const kind of ["empty", "refused", "failed", "cancelled"]) {
      const ended = view({ status: "failed", outcome: { kind, code: kind === "cancelled" ? null : "test" }, result: null });
      assert.equal(ended.kind, kind);
      messages[kind] = ended.message;
    }
    for (const [kind, message] of Object.entries(messages)) {
      for (const [other, pattern] of Object.entries(SAID)) assert.equal(pattern.test(message), other === kind, `${kind}: ${message}`);
    }
  });
}
