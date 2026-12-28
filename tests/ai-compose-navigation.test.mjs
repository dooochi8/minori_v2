import assert from "node:assert/strict";
import test from "node:test";

import { aiMailSourcePath, aiRunDetailPath } from "../apps/client/dist/types/app/ai-results/paths.js";
import { mailComposeReturn } from "../apps/client/dist/types/app/mail-compose/generation-model.js";

const garden = (id) => ({ id, name: id, slug: id, role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } });
const ready = { kind: "ready", gardens: [garden("garden-one"), garden("garden-two")], selectedGardenId: "garden-one" };
const home = { navigation: "home" };
const params = (search) => new URLSearchParams(search);

test("メール返信は元の結果がないときホームを選び、ホームへ戻る", () => {
  for (const search of ["", "?organizationId=garden-one", "?sourceRunId=run-one", "?runId=run-one&organizationId=garden-one"]) {
    assert.deepEqual(mailComposeReturn(ready, params(search)), home, search);
  }
});

test("所属する園の結果から来たときはAI結果を選び、元の結果の詳細へ戻る", () => {
  assert.deepEqual(mailComposeReturn(ready, params("?sourceRunId=run-one&organizationId=garden-two")), { navigation: "runs", to: "/runs/run-one?organizationId=garden-two" });
});

test("所属外の園や、園の一覧が確定していないときは、開けない詳細へ戻さずホームへ戻る", () => {
  const search = params("?sourceRunId=run-one&organizationId=garden-other");
  assert.deepEqual(mailComposeReturn(ready, search), home);
  for (const state of [{ kind: "loading" }, { kind: "unconnected" }, { kind: "empty" }, { kind: "failed", message: "x" }]) {
    assert.deepEqual(mailComposeReturn(state, params("?sourceRunId=run-one&organizationId=garden-one")), home, state.kind);
  }
});

test("AI結果の詳細と元の結果の編集のURLはrunIdと園IDをエンコードする", () => {
  assert.equal(aiRunDetailPath("run/1", "garden&1"), "/runs/run%2F1?organizationId=garden%261");
  assert.equal(aiMailSourcePath("run/1", "garden&1"), "/ai/mail?sourceRunId=run%2F1&organizationId=garden%261");
  const state = { ...ready, gardens: [garden("garden&1")] };
  assert.deepEqual(mailComposeReturn(state, params(aiMailSourcePath("run/1", "garden&1").split("?")[1])), { navigation: "runs", to: "/runs/run%2F1?organizationId=garden%261" });
});
