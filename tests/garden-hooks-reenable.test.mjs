import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useGardens } = await import("../apps/client/dist/types/app/garden-hooks.js");
const { gardenSelection } = await import("../apps/client/dist/types/app/garden-selection.js");

const USER = "user-1";
const body = {
  userId: USER,
  organizations: [{ id: "garden-a", name: "garden-a", slug: "garden-a", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }],
};

test("一時的に無効にした後、同じ本人・世代で再び有効にしても、新しい取得が終わるまで前回のreadyを見せない", async () => {
  gardenSelection.clear(USER);
  let respond = (response) => response;
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const rendered = [];
  const report = (state) => { rendered.push(state.kind); };
  function Harness({ enabled, onRender }) {
    onRender(useGardens({ enabled, identityKey: USER }).state);
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(Harness, { enabled: true, onRender: report }));
    for (let attempt = 0; attempt < 20 && rendered.at(-1) !== "ready"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
  assert.equal(rendered.at(-1), "ready");

  await act(async () => { root.render(createElement(Harness, { enabled: false, onRender: report })); });
  assert.equal(rendered.at(-1), "unconnected");

  const pending = new Promise((resolve) => { respond = resolve; });
  globalThis.fetch = () => pending;
  rendered.length = 0;
  await act(async () => { root.render(createElement(Harness, { enabled: true, onRender: report })); });
  assert.equal(rendered.includes("ready"), false, `再有効化後の描画: ${rendered.join(",")}`);
  assert.equal(rendered.at(-1), "loading");

  await act(async () => {
    respond(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    for (let attempt = 0; attempt < 20 && rendered.at(-1) !== "ready"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
  assert.equal(rendered.at(-1), "ready");
  await act(async () => { root.unmount(); });
  container.remove();
});
