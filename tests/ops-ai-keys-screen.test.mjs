import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { isOpsOverview } from "../packages/contracts/dist/index.js";
import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const { default: Ops } = await import("../apps/client/dist/types/app/routes/ops.js");

const OPERATOR = "operator-1";

function organization(id, name, aiKeys) {
  return {
    id, name, status: "active", active_member_count: 1, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null,
    feature_suspensions: [], quota_grants: [], ai_keys: aiKeys,
  };
}

const OVERVIEW = {
  operator_user_id: OPERATOR, as_of: "2026-12-30T03:00:00.000Z", period: "2026-12",
  organizations: [
    organization("garden-a", "ひかり園", { anthropic: "usable", google: "needs_check" }),
    organization("garden-b", "こもれび園", { anthropic: "unregistered", google: "unregistered" }),
  ],
  organizations_truncated: false, users: [], users_truncated: false, errors: [], errors_truncated: false,
  client_errors: [], client_errors_truncated: false, audit_logs: [], skipped_rows: 0,
};

const byTag = (root, tagName) => findAll(root, (node) => node.tagName === tagName);

async function renderOps(overview, readyText) {
  assert.ok(isOpsOverview(overview), "試験の入力は運営画面の契約を満たすこと");
  const respond = async (path) => {
    if (path.includes("/api/v1/ops/overview")) return Response.json(overview);
    return path.includes("/api/v1/ops/") ? new Response("", { status: 503 }) : undefined;
  };
  const view = await renderSignedInRoute(Ops, "/ops", { userId: OPERATOR, organizations: [] },
    (container) => container.textContent.includes(readyText), { respond });
  assert.ok(view.ready, view.container.textContent.slice(0, 400));
  return view;
}

const STATUS_NOTE = "APIキーの「使えます」は、直近の生成が支払いなどの理由で断られていても表示します。登録や確かめ直しは、園長（管理者）が設定の画面で行います。";

test("T-KEY-01 運営画面の園の表は、API キーを事業者ごとの状態の札だけで出し、その欄に操作を置かない", async () => {
  const view = await renderOps(OVERVIEW, "こもれび園");
  assert.ok(view.container.textContent.includes(STATUS_NOTE), "使えますの意味と、直す人を伝える");

  const [table] = byTag(view.container, "TABLE").filter((candidate) => candidate.textContent.includes("ひかり園"));
  const headings = byTag(byTag(table, "THEAD")[0], "TH").map((heading) => heading.textContent);
  const column = headings.indexOf("APIキー");
  assert.ok(column > 0, headings.join("・"));
  const cells = byTag(byTag(table, "TBODY")[0], "TR").map((row) => row.children[column]);
  assert.deepEqual(cells.map((cell) => byTag(cell, "LI").map((entry) => entry.textContent)), [
    ["Claude使えます", "Gemini要確認"],
    ["Claude未登録", "Gemini未登録"],
  ]);
  for (const cell of cells) {
    assert.equal(findAll(cell, (node) => ["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(node.tagName)).length, 0);
  }
  view.unmount();
});

test("運営画面は、園がまだないときに API キーの説明を出さない", async () => {
  const view = await renderOps({ ...OVERVIEW, organizations: [] }, "園はまだありません。");
  assert.equal(view.container.textContent.includes(STATUS_NOTE), false);
  view.unmount();
});
