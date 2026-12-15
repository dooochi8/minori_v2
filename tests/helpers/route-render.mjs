import { readFile } from "node:fs/promises";
import { IDBFactory } from "fake-indexeddb";

const reactRouterPackage = new URL("../../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { act, createElement } = await import("../../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../../apps/client/node_modules/react-dom/client.js");
const { createMemoryRouter, RouterProvider } = await import(new URL(reactRouterEntry, reactRouterPackage).href);

globalThis.indexedDB = new IDBFactory();

const GARDEN_SELECT_LABEL = "利用する園を選択";

function elements(node, predicate, found = []) {
  if (node.nodeType === 1 && predicate(node)) found.push(node);
  for (const child of node.childNodes) elements(child, predicate, found);
  return found;
}

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function installFetch(organizations) {
  const user = { id: organizations.userId, name: "みのり先生", email: "minori@example.com" };
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/auth/get-session")) return json({ status: "authenticated", user });
    if (url.includes("/api/v1/organizations")) return json(organizations);
    return new Response("missing", { status: 404 });
  };
}

function gardenSelect(container) {
  return elements(container, (node) => node.tagName === "SELECT" &&
    node.parentNode?.tagName === "LABEL" && node.parentNode.textContent.startsWith(GARDEN_SELECT_LABEL))[0] ?? null;
}

function shownGarden(container) {
  const [panel] = elements(container, (node) => node.getAttribute("class") === "garden-panel__selected");
  return panel === undefined ? null : elements(panel, (node) => node.tagName === "STRONG")[0]?.textContent ?? null;
}

async function settle(isSettled) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (isSettled()) return;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  }
  throw new Error(`画面が落ち着かない: ${document.body.textContent.slice(0, 300)}`);
}

export async function renderRoute(Screen, url, organizations) {
  installFetch(organizations);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = createMemoryRouter([{ path: "*", Component: Screen }], { initialEntries: [url] });
  await act(async () => { root.render(createElement(RouterProvider, { router })); });
  await settle(() => gardenSelect(container) !== null);
  return {
    search: () => router.state.location.search,
    shownGarden: () => shownGarden(container),
    async chooseGarden(gardenId) {
      const select = gardenSelect(container);
      await act(async () => {
        select.value = gardenId;
        select.dispatchEvent({ type: "change", bubbles: true, defaultPrevented: false, preventDefault() {}, stopPropagation() {} });
      });
      await settle(() => shownGarden(container) === gardenId);
    },
    unmount() {
      act(() => { root.unmount(); });
      container.remove();
      router.dispose();
    },
  };
}
