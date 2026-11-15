import { register } from "node:module";
import { parentPort, workerData } from "node:worker_threads";

import { installMinDom } from "./min-dom.mjs";

register(new URL("./resolve-js-extension.mjs", import.meta.url));

const window = installMinDom();
if (workerData.storage !== null) window.sessionStorage.setItem(workerData.key, workerData.storage);
globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/v1/organizations")) return new Response("missing", { status: 404 });
  return new Response(JSON.stringify(workerData.body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

const { act, createElement } = await import("../../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../../apps/client/node_modules/react-dom/client.js");
const { useGardens } = await import("../../apps/client/dist/types/app/garden-hooks.js");

const rootEl = document.createElement("div");
document.body.appendChild(rootEl);
const root = createRoot(rootEl);
const current = { state: null };
const report = (state) => { current.state = state; };
function Harness({ onRender }) {
  onRender(useGardens({ enabled: true, identityKey: workerData.userId }).state);
  return null;
}
await act(async () => {
  root.render(createElement(Harness, { onRender: report }));
  for (let attempt = 0; attempt < 20 && current.state?.kind !== "ready"; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
});
parentPort.postMessage({
  kind: current.state?.kind ?? "missing",
  selectedGardenId: current.state?.kind === "ready" ? current.state.selectedGardenId : null,
});
await act(() => { root.unmount(); });
