import assert from "node:assert/strict";
import { register } from "node:module";
import { Worker } from "node:worker_threads";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useGardens } = await import("../apps/client/dist/types/app/garden-hooks.js");
const { useMailGardenChoice } = await import("../apps/client/dist/types/app/mail-compose/garden-choice.js");
const { GARDEN_SELECTION_KEY, gardenSelection } = await import("../apps/client/dist/types/app/garden-selection.js");
const { default: Mail } = await import("../apps/client/dist/types/app/routes/mail.js");
const { renderGardenRoute } = await import("./helpers/garden-route.mjs");

const USER = "user-1";
const MAIL_LOCATION = Object.freeze({
  key: "mail",
  pathname: "/ai/mail",
  search: "",
  hash: "",
});

function organizations(ids) {
  return {
    userId: USER,
    organizations: ids.map((id) => ({ id, name: id, slug: id, role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } })),
  };
}

function installFetch(body) {
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("/api/v1/organizations")) return new Response("missing", { status: 404 });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

function storedGardenId() {
  const raw = window.sessionStorage.getItem(GARDEN_SELECTION_KEY);
  return raw === null ? null : JSON.parse(raw).gardenId;
}

async function mountChoice(params, location) {
  const rootEl = document.createElement("div");
  document.body.appendChild(rootEl);
  const root = createRoot(rootEl);
  const current = { gardens: null, choice: null };
  const report = (gardens, choice) => {
    current.gardens = gardens;
    current.choice = choice;
  };
  function Harness({ onRender }) {
    const gardens = useGardens({ enabled: true, identityKey: USER });
    onRender(gardens, useMailGardenChoice(gardens, params, location));
    return null;
  }
  await act(async () => {
    root.render(createElement(Harness, { onRender: report }));
    for (let attempt = 0; attempt < 20 && current.gardens?.state.kind !== "ready"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
  return {
    current,
    unmount() {
      act(() => { root.unmount(); });
      rootEl.remove();
    },
  };
}

function reloadSelected(storage, ids) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./helpers/garden-reload-worker.mjs", import.meta.url), {
      workerData: { storage, key: GARDEN_SELECTION_KEY, body: organizations(ids), userId: USER },
    });
    worker.once("message", (message) => resolve(message));
    worker.once("error", reject);
  });
}

test("mailの画面を描画し、URLの表示園を出して内部の園を選び直すと保存し、URLの園指定を外す", async () => {
  gardenSelection.clear(USER);
  window.sessionStorage.clear();
  const view = await renderGardenRoute(Mail, "/ai/mail?runId=run-1&organizationId=garden-b", organizations(["garden-a", "garden-b"]));
  try {
    assert.equal(view.shownGardenId(), "garden-b");
    assert.equal(storedGardenId(), null);
    await view.chooseGarden("garden-a");
    assert.equal(view.search(), "");
    assert.equal(view.keepsScroll(), false, "園を替えたら一番上から見せる");
    assert.equal(storedGardenId(), "garden-a");
  } finally {
    view.unmount();
  }
  const reloaded = await reloadSelected(window.sessionStorage.getItem(GARDEN_SELECTION_KEY), ["garden-b", "garden-a"]);
  assert.equal(reloaded.selectedGardenId, "garden-a");
});

test("園Bを選んでreloadするとBのまま", async () => {
  gardenSelection.clear(USER);
  window.sessionStorage.clear();
  installFetch(organizations(["garden-a", "garden-b"]));
  const mounted = await mountChoice(new URLSearchParams(), MAIL_LOCATION);
  try {
    assert.equal(mounted.current.gardens.state.selectedGardenId, "garden-a");
    await act(async () => { mounted.current.choice.chooseGarden("garden-b"); });
    assert.equal(storedGardenId(), "garden-b");
  } finally {
    mounted.unmount();
  }
  const reloaded = await reloadSelected(window.sessionStorage.getItem(GARDEN_SELECTION_KEY), ["garden-a", "garden-b"]);
  assert.equal(reloaded.selectedGardenId, "garden-b");
});

test("URLの表示園B・内部AでAを選び直すと保存され、reload後もA", async () => {
  gardenSelection.clear(USER);
  window.sessionStorage.clear();
  installFetch(organizations(["garden-a", "garden-b"]));
  const params = new URLSearchParams("runId=run-1&organizationId=garden-b");
  const location = { ...MAIL_LOCATION, search: `?${params.toString()}` };
  const mounted = await mountChoice(params, location);
  try {
    assert.equal(mounted.current.gardens.state.selectedGardenId, "garden-a");
    assert.equal(mounted.current.choice.gardenState.selectedGardenId, "garden-b");
    await act(async () => { mounted.current.choice.chooseGarden("garden-a"); });
    assert.equal(storedGardenId(), "garden-a");
  } finally {
    mounted.unmount();
  }
  const reloaded = await reloadSelected(window.sessionStorage.getItem(GARDEN_SELECTION_KEY), ["garden-b", "garden-a"]);
  assert.equal(reloaded.selectedGardenId, "garden-a");
});
