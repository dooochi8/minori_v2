import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useGardens } = await import("../apps/client/dist/types/app/garden-hooks.js");
const { usePlainGardenChoice } = await import("../apps/client/dist/types/app/plain-garden-choice.js");
const { GARDEN_SELECTION_KEY, gardenSelection } = await import("../apps/client/dist/types/app/garden-selection.js");
const { renderGardenRoute } = await import("./helpers/garden-route.mjs");

const USER = "user-1";
const CHOOSES_ONLY_THROUGH_PLAIN_GARDEN_CHOICE = /^(?![\s\S]*gardens\.choose)[\s\S]*usePlainGardenChoice\(gardens, location\)/u;
const screens = [
  { name: "home", pathname: "/", route: "home" },
  { name: "image-prep", pathname: "/image-prep", route: "image-prep" },
];

function organizations(ids) {
  return { userId: USER, organizations: ids.map((id) => ({ id, name: id, slug: id, role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } })) };
}
function installFetch(body) {
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("/api/v1/organizations")) return new Response("missing", { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}
function storedGardenId() {
  const raw = window.sessionStorage.getItem(GARDEN_SELECTION_KEY);
  return raw === null ? null : JSON.parse(raw).gardenId;
}
async function mountChoice(location) {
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
    onRender(gardens, usePlainGardenChoice(gardens, location));
    return null;
  }
  await act(async () => {
    root.render(createElement(Harness, { onRender: report }));
    for (let attempt = 0; attempt < 20 && current.gardens?.state.kind !== "ready"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
  return { current, unmount() { act(() => { root.unmount(); }); rootEl.remove(); } };
}
function reloadSelected(storage, ids) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./helpers/garden-reload-worker.mjs", import.meta.url), {
      workerData: { storage, key: GARDEN_SELECTION_KEY, body: organizations(ids), userId: USER },
    });
    worker.once("message", resolve);
    worker.once("error", reject);
  });
}

for (const screen of screens) {
  test(`${screen.name}のrouteは表示園の選択要求で確定する（表示園と内部の園が常に同じで、gardens.chooseを直接呼んでも挙動では区別できないため）`, async () => {
    const route = await readFile(new URL(`../apps/client/app/routes/${screen.route}.tsx`, import.meta.url), "utf8");
    assert.match(route, CHOOSES_ONLY_THROUGH_PLAIN_GARDEN_CHOICE);
  });

  test(`${screen.name}の画面を描画し、園Bを選ぶと保存してreload後もBのまま`, async () => {
    gardenSelection.clear(USER);
    window.sessionStorage.clear();
    const { default: Screen } = await import(`../apps/client/dist/types/app/routes/${screen.route}.js`);
    const view = await renderGardenRoute(Screen, screen.pathname, organizations(["garden-a", "garden-b"]));
    try {
      assert.equal(view.shownGardenId(), "garden-a");
      await view.chooseGarden("garden-b");
      assert.equal(storedGardenId(), "garden-b");
    } finally {
      view.unmount();
    }
    assert.equal((await reloadSelected(window.sessionStorage.getItem(GARDEN_SELECTION_KEY), ["garden-a", "garden-b"])).selectedGardenId, "garden-b");
  });

  test(`${screen.name}で園Bを選んでreloadするとBのまま`, async () => {
    gardenSelection.clear(USER);
    window.sessionStorage.clear();
    installFetch(organizations(["garden-a", "garden-b"]));
    const mounted = await mountChoice({ key: screen.name, pathname: screen.pathname, search: "", hash: "" });
    try {
      assert.equal(mounted.current.gardens.state.selectedGardenId, "garden-a");
      await act(async () => { mounted.current.choice.chooseGarden("garden-b"); });
      assert.equal(storedGardenId(), "garden-b");
    } finally {
      mounted.unmount();
    }
    assert.equal((await reloadSelected(window.sessionStorage.getItem(GARDEN_SELECTION_KEY), ["garden-a", "garden-b"])).selectedGardenId, "garden-b");
  });
}
