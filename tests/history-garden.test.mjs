import assert from "node:assert/strict";
import test from "node:test";

import { GARDEN, USER, json, organizations } from "./helpers/text-app-server.mjs";

const { button, findAll, gardenSelect, messages, open, press, renderSignedInRoute, type, waitUntil, window } = await import("./helpers/text-compose-screen.mjs");
const { ALL_APPS } = await import("./helpers/all-app-screens.mjs");
const { ACCEPTANCE_RECOVERY } = await import("../apps/client/dist/types/app/acceptance-recovery/table.js");
const { default: Run } = await import("../apps/client/dist/types/app/routes/run.js");
const { default: Runs } = await import("../apps/client/dist/types/app/routes/runs.js");
const { GARDEN_SELECTION_KEY } = await import("../apps/client/dist/types/app/garden-selection.js");

const NO_BOX = { x: 0, y: 0, top: 0, right: 0, bottom: 0, left: 0, width: 0, height: 0 };
window.Element.prototype.getBoundingClientRect = () => NO_BOX;
globalThis.getComputedStyle = window.getComputedStyle;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

const UPDATED = "2026-12-29T00:00:00.000Z";
const IMAGE_RESULT = { reference: "artifact-run-1", kind: "image", file_id: "file-1", content_type: "image/png", width: 1024, height: 1024, byte_length: 512 };
const GENERATED_GARDEN = "garden-2";
const GARDENS = [GARDEN, GENERATED_GARDEN];
const HISTORY_OF_GENERATED = `/runs?organizationId=${GENERATED_GARDEN}`;
const NAVIGATIONS = 2;
const NOT_MEMBER = "開こうとした園のAI結果は表示できません";

const historyLinks = (container) => findAll(container, (node) => node.tagName === "A" && /^\/runs(?:\?|$)/u.test(node.getAttribute("href") ?? "")).map((node) => node.getAttribute("href"));
const shown = (container) => gardenSelect(container)?.value;
const reach = async (view, condition, message) => assert.equal(await waitUntil(condition), true, `${message}\n${view.container.textContent.slice(0, 600)}`);

const isImage = ({ featureId }) => ACCEPTANCE_RECOVERY[featureId].kind === "check_history_instead";

const KEEPS_INPUT_ON_403 = new Set(["youroku"]);
const RUN_ENDINGS = {
  "結果を開けた": { intercept: null, links: () => 0 },
  "403で開けない": { intercept: 403, links: (app) => isImage(app) || KEEPS_INPUT_ON_403.has(app.featureId) ? 1 : 0 },
  "404で開けない": { intercept: 404, links: (app) => isImage(app) ? 1 : 0 },
};

for (const app of Object.values(ALL_APPS)) {
  for (const [ending, { intercept, links }] of Object.entries(RUN_ENDINGS)) {
    test(`${app.featureId}：選んでいる園と違う園の実行のURLを開き、${ending}とき、履歴へのリンクはどれも実行の園を開く`, async () => {
      let asked = 0;
      const prepare = (server) => {
        server.runOverrides = { organization_id: GENERATED_GARDEN, ...(isImage(app) ? { result: IMAGE_RESULT, updated_at: UPDATED, input: null } : {}) };
        server.intercept = ({ method, path }) => {
          if (method !== "GET" || !path.startsWith("/ai-runs/")) return undefined;
          asked += 1;
          return intercept === null ? undefined : json({ code: "REFUSED", message: "表示できません。" }, intercept);
        };
      };
      const expected = NAVIGATIONS + links(app);
      const view = await open(app, { gardens: GARDENS, search: `?runId=run-1&organizationId=${GENERATED_GARDEN}`, prepare, ready: () => asked > 0 });
      try {
        await reach(view, () => historyLinks(view.container).length === expected, "履歴へのリンクが出るはず");
        assert.deepEqual(historyLinks(view.container), Array(expected).fill(HISTORY_OF_GENERATED));
      } finally { view.unmount(); }
    });
  }
}

test("所属が1園だけでも、ナビの履歴のリンクはその園を指定する", async () => {
  const view = await open(ALL_APPS.seisaku);
  try {
    assert.deepEqual(historyLinks(view.container), Array(NAVIGATIONS).fill(`/runs?organizationId=${GARDEN}`));
  } finally { view.unmount(); }
});

async function openRoute(Screen, url, { ids = GARDENS, ready, path, answerGardens, run } = {}) {
  window.sessionStorage.clear();
  const asked = [];
  const exported = [];
  const respond = (requested, init) => {
    const { pathname, searchParams } = new URL(requested, "http://screen.invalid");
    if (pathname === "/api/v1/organizations" && answerGardens !== undefined) return answerGardens();
    if (pathname === "/api/v1/exports") exported.push(JSON.parse(init.body).organization_id);
    if (pathname.startsWith("/api/v1/ai-runs/") && run !== undefined) return json(run);
    if (pathname.startsWith("/api/v1/ai-runs/")) return json({ code: "NOT_FOUND", message: "見つかりません。" }, 404);
    const organizationId = /^\/api\/v1\/organizations\/([^/]+)\/ai-runs$/u.exec(pathname)?.[1] ?? searchParams.get("organization_id");
    if (organizationId === undefined || organizationId === null || !pathname.endsWith("/ai-runs")) return undefined;
    asked.push(organizationId);
    return json({ items: [], next_cursor: null });
  };
  const view = await renderSignedInRoute(Screen, url, organizations(ids), ready, { respond, path });
  assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  return { ...view, asked, exported };
}

const savedGarden = () => JSON.parse(window.sessionStorage.getItem(GARDEN_SELECTION_KEY) ?? "null")?.gardenId ?? null;
const openHistory = (search, options) => openRoute(Runs, `/runs${search}`, { ready: (container) => gardenSelect(container) !== undefined, ...options });

test("園を指定した履歴は、その園の履歴だけを読み、選んでいる園は書き換えない", async () => {
  const view = await openHistory(`?organizationId=${GENERATED_GARDEN}`);
  try {
    await reach(view, () => view.asked.length > 0, "履歴を読むはず");
    assert.equal(shown(view.container), GENERATED_GARDEN);
    assert.deepEqual(new Set(view.asked), new Set([GENERATED_GARDEN]));
    assert.equal(savedGarden(), null);
    assert.equal(view.container.textContent.includes(NOT_MEMBER), false);
    assert.deepEqual(historyLinks(view.container), Array(NAVIGATIONS).fill(HISTORY_OF_GENERATED));
  } finally { view.unmount(); }
});

test("園を指定した履歴で別の園を選ぶと、指定を外して選んだ園に切り替え、選択を保存する", async () => {
  const view = await openHistory(`?organizationId=${GENERATED_GARDEN}&keep=1`);
  try {
    await type(gardenSelect(view.container), GARDEN);
    await reach(view, () => view.asked.includes(GARDEN), "選んだ園の履歴を読むはず");
    assert.equal(shown(view.container), GARDEN);
    assert.equal(view.router.state.location.search, "?keep=1");
    assert.deepEqual([view.router.state.historyAction, view.router.state.preventScrollReset], ["REPLACE", true]);
    assert.equal(savedGarden(), GARDEN);
  } finally { view.unmount(); }
});

for (const [name, search] of [["ない", ""], ["空", "?organizationId="]]) {
  test(`園の指定が${name}履歴は、選んでいる園の履歴を読む`, async () => {
    const view = await openHistory(search);
    try {
      await reach(view, () => view.asked.length > 0, "履歴を読むはず");
      assert.deepEqual([shown(view.container), ...new Set(view.asked)], [GARDEN, GARDEN]);
      assert.equal(view.container.textContent.includes(NOT_MEMBER), false);
    } finally { view.unmount(); }
  });
}

for (const ids of [GARDENS, [GARDEN]]) {
  test(`所属していない園を指定した履歴は、別の園の履歴だと伝えてから、選んでいる園の履歴を出す（所属 ${ids.length} 園）`, async () => {
    const view = await openHistory("?organizationId=garden-left", { ids, ready: (container) => container.textContent.includes(NOT_MEMBER) });
    try {
      assert.equal(messages(view.container, "status").some((text) => text.includes(`「${GARDEN}園」の結果です。`)), true);
      await reach(view, () => view.asked.length > 0, "履歴を読むはず");
      assert.deepEqual(new Set(view.asked), new Set([GARDEN]));
    } finally { view.unmount(); }
  });
}

test("園を指定した履歴で「書き出す」を押すと、表示している園だけを書き出す", async () => {
  const view = await openHistory(`?organizationId=${GENERATED_GARDEN}`);
  try {
    await press(button(view.container, "書き出す"));
    await reach(view, () => view.exported.length > 0, "書き出しを頼むはず");
    assert.deepEqual(view.exported, [GENERATED_GARDEN]);
  } finally { view.unmount(); }
});

for (const [name, answer] of [["取れなかった", () => json({ code: "INTERNAL_ERROR", message: "失敗しました。" }, 500)], ["まだ取れていない", () => new Promise(() => {})]]) {
  test(`園の一覧が${name}とき、ナビの履歴のリンクは URL の園の指定を引き継ぐ`, async () => {
    for (const [search, expected] of [[`?organizationId=${GENERATED_GARDEN}`, HISTORY_OF_GENERATED], ["", "/runs"]]) {
      const view = await openHistory(search, { answerGardens: answer, ready: (container) => historyLinks(container).length > 0 });
      try {
        assert.deepEqual(historyLinks(view.container), Array(NAVIGATIONS).fill(expected));
      } finally { view.unmount(); }
    }
  });
}

for (const [name, search, ids, garden] of [
  ["選んでいる園と違う園を指定した", `?organizationId=${GENERATED_GARDEN}`, GARDENS, GENERATED_GARDEN],
  ["園の指定がなく、所属が1園の", "", [GARDEN], GARDEN],
  ["所属していない園を指定した", "?organizationId=garden-left", GARDENS, GARDEN],
]) {
  test(`${name}詳細では、ナビも「AI結果の一覧へ戻る」も同じ園の履歴を開く`, async () => {
    const expected = Array(NAVIGATIONS + 1).fill(`/runs?organizationId=${garden}`);
    const view = await openRoute(Run, `/runs/run-1${search}`, { ids, path: "/runs/:runId", ready: (container) => historyLinks(container).length === expected.length });
    try {
      await reach(view, () => historyLinks(view.container).includes(expected[0]), "園が決まるはず");
      assert.deepEqual(historyLinks(view.container), expected);
    } finally { view.unmount(); }
  });
}

test("結果を開けた詳細でも、ナビと「AI結果の一覧へ戻る」は結果の園の履歴を開く", async () => {
  const run = {
    run_id: "run-1", organization_id: GENERATED_GARDEN, user_id: USER, feature_id: "nurie", status: "succeeded", settlement_status: "settled",
    outcome: { kind: "completed", code: null }, artifact_ids: ["artifact-run-1"], result: IMAGE_RESULT, updated_at: UPDATED, input: null,
  };
  const opened = (container) => findAll(container, (node) => node.tagName === "H1" && node.textContent === "ぬりえ").length === 1;
  const view = await openRoute(Run, `/runs/run-1?organizationId=${GENERATED_GARDEN}`, { run, path: "/runs/:runId", ready: opened });
  try {
    assert.deepEqual(historyLinks(view.container), Array(NAVIGATIONS + 1).fill(HISTORY_OF_GENERATED));
  } finally { view.unmount(); }
});
