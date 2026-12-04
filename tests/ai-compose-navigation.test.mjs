import assert from "node:assert/strict";
import test from "node:test";

import { aiRunDetailPath } from "../apps/client/dist/types/app/ai-results/model.js";
import { mailComposeReturn } from "../apps/client/dist/types/app/mail-compose/model.js";

const home = { kind: "home", navigation: "home", to: "/" };
const source = (overrides = {}) => ({ runId: "run-one", organizationId: "garden-one", scopeInvalid: false, ...overrides });

test("メール返信は元の結果がないときホームを選び、ホームへ戻る", () => {
  assert.deepEqual(mailComposeReturn(source({ runId: "", organizationId: "" })), home);
  assert.deepEqual(mailComposeReturn(source({ runId: "" })), home);
  assert.deepEqual(mailComposeReturn(source({ organizationId: "" })), home);
});

test("メール返信はAI結果の詳細から来たときAI結果を選び、元の結果の詳細へ戻る", () => {
  assert.deepEqual(mailComposeReturn(source()), { kind: "source-run", navigation: "runs", to: "/runs/run-one?organizationId=garden-one" });
});

test("所属外の園の結果を指すときは、開けない詳細へ戻さずホームへ戻る", () => {
  assert.deepEqual(mailComposeReturn(source({ scopeInvalid: true })), home);
});

test("AI結果の詳細のURLはrunIdと園IDをエンコードする", () => {
  assert.equal(aiRunDetailPath("run/1", "garden&1"), "/runs/run%2F1?organizationId=garden%261");
  assert.equal(mailComposeReturn(source({ runId: "run/1", organizationId: "garden&1" })).to, "/runs/run%2F1?organizationId=garden%261");
});
