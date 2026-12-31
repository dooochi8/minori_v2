import { readFile } from "node:fs/promises";
import { IDBFactory } from "fake-indexeddb";

import { EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION } from "../../packages/contracts/dist/index.js";
import { MinEvent, findAll } from "./min-dom.mjs";
import { requestUrl } from "./request-url.mjs";

const reactRouterPackage = new URL("../../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { act, createElement } = await import("../../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../../apps/client/node_modules/react-dom/client.js");
const { createMemoryRouter, RouterProvider } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { resetSharedSession, sharedSessionMemory } = await import("../../apps/client/dist/types/app/app-shell-model.js");

globalThis.indexedDB = new IDBFactory();

const GARDEN_SELECT_LABEL = "利用する園を選択";
const SETTLE_ATTEMPTS = 200;

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

export function externalAiConsentRecord(userId, overrides = {}) {
  return {
    id: "external-ai-consent", purpose: "external_ai", actor_user_id: userId, resource_scope: EXTERNAL_AI_CONSENT_SCOPE,
    consent_version: EXTERNAL_AI_CONSENT_VERSION, recorded_at: "2026-12-16T00:00:00.000Z", withdrawn_at: null, ...overrides,
  };
}

function grantedConsents(user) {
  return async () => json({ consents: [externalAiConsentRecord(user.id)] });
}

function signedInFetch(organizations, consents, respond) {
  const user = { id: organizations.userId, name: "みのり先生", email: "minori@example.com" };
  const answerConsents = consents ?? grantedConsents(user);
  return async (input, init) => {
    const url = requestUrl(input);
    const answered = await respond?.(url, init);
    if (answered !== undefined) return answered;
    if (url.includes("/api/auth/get-session")) return json({ status: "authenticated", user });
    if (url.includes("/api/v1/organizations")) return json(organizations);
    if (url.includes("/api/v1/consents")) return answerConsents(url, init);
    return new Response("missing", { status: 404 });
  };
}

function gardenSelect(container) {
  return findAll(container, (node) => node.tagName === "SELECT" &&
    node.parentNode?.tagName === "LABEL" && node.parentNode.textContent.startsWith(GARDEN_SELECT_LABEL))[0] ?? null;
}

function shownGardenId(container) {
  const select = gardenSelect(container);
  const [panel] = findAll(container, (node) => node.getAttribute("class") === "garden-panel__selected");
  const name = panel === undefined ? undefined : findAll(panel, (node) => node.tagName === "STRONG")[0]?.textContent;
  if (select === null || name === undefined) return null;
  const matches = select.options.filter((option) => option.textContent === name);
  return matches.length === 1 ? matches[0].getAttribute("value") : null;
}

export async function waitUntil(condition, { attempts = SETTLE_ATTEMPTS } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (condition()) return true;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  }
  return condition();
}

export { act };

export async function renderRoute(Screen, url, isReady, { path = "*", attempts, rememberedSession = null } = {}) {
  resetSharedSession();
  if (rememberedSession !== null) sharedSessionMemory.remember(rememberedSession);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = createMemoryRouter([{ path, Component: Screen }], { initialEntries: [url] });
  const unmount = () => {
    act(() => { root.unmount(); });
    container.remove();
    router.dispose();
  };
  await act(async () => { root.render(createElement(RouterProvider, { router })); });
  return { container, router, unmount, ready: await waitUntil(() => isReady(container), { attempts }) };
}

export async function renderSignedInRoute(Screen, url, organizations, isReady, { consents, respond, rememberedSession, path } = {}) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = signedInFetch(organizations, consents, respond);
  const view = await renderRoute(Screen, url, isReady, { rememberedSession, path });
  return {
    ...view,
    unmount: () => {
      view.unmount();
      globalThis.fetch = originalFetch;
    },
  };
}

export async function renderGardenRoute(Screen, url, organizations) {
  const { container, router, unmount, ready } = await renderSignedInRoute(Screen, url, organizations, (node) => shownGardenId(node) !== null);
  if (!ready) {
    const text = container.textContent.slice(0, 300);
    unmount();
    throw new Error(`園の選択欄が表示されない: ${text}`);
  }
  return {
    search: () => router.state.location.search,
    keepsScroll: () => router.state.preventScrollReset,
    shownGardenId: () => shownGardenId(container),
    async chooseGarden(gardenId) {
      const before = { search: router.state.location.search, shown: shownGardenId(container) };
      const select = gardenSelect(container);
      await act(async () => {
        select.value = gardenId;
        select.dispatchEvent(new MinEvent("change", { bubbles: true }));
      });
      await waitUntil(() => router.state.location.search !== before.search || shownGardenId(container) !== before.shown);
    },
    unmount,
  };
}
