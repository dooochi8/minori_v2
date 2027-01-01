import { readFile, readdir } from "node:fs/promises";
import { register } from "node:module";
import { parentPort } from "node:worker_threads";

import { MinEvent, buttonsNamed, byId, enterValue, findAll, installMinDom } from "./min-dom.mjs";
import { requestUrl } from "./request-url.mjs";

register(new URL("./resolve-js-extension.mjs", import.meta.url));
register(new URL("./ignore-css.mjs", import.meta.url));
function installRouterDom() {
  const window = installMinDom();
  window.history = { replaceState() {} };
  document.oninput = null;
  return window;
}

const window = installRouterDom();

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);
const SETTLE_ATTEMPTS = 2_000;
const LINK_ATTRIBUTES = ["href", "src", "srcset", "srcdoc", "action", "formaction", "xlink:href"];
const UNRECORDED_HTML_WRITERS = ["outerHTML", "insertAdjacentHTML"];
const ICON_DIRECTORY = new URL("../../apps/client/node_modules/madeofjelly/icons/", import.meta.url);
const ICON_SOURCES = await Promise.all((await readdir(ICON_DIRECTORY)).map((file) => readFile(new URL(file, ICON_DIRECTORY), "utf8")));
const ICON_MARKUPS = new Set(ICON_SOURCES.flatMap((source) => source.match(/<svg [\s\S]*?<\/svg>/gu) ?? []));
if (ICON_MARKUPS.size < ICON_SOURCES.length) throw new Error("madeofjelly のアイコンの SVG を読み取れない");

const pendingFetches = new Map();
let nextFetchId = 0;
let currentScreenId = null;

globalThis.fetch = async (input, init) => {
  const request = new Request(new URL(requestUrl(input), "http://screen.invalid"), input instanceof Request ? input : init);
  const url = new URL(request.url);
  const id = nextFetchId++;
  const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
  const answered = new Promise((resolve, reject) => pendingFetches.set(id, { resolve, reject }));
  parentPort.postMessage({ type: "fetch", id, screenId: currentScreenId, path: `${url.pathname}${url.search}`, method: request.method, headers: [...request.headers], body }, body === null ? [] : [body]);
  const answer = await answered;
  return new Response(NULL_BODY_STATUSES.has(answer.status) ? null : answer.body, { status: answer.status, headers: answer.headers });
};

const { act, renderRoute, waitUntil } = await import("./garden-route.mjs");
const { default: SharedArtifact } = await import("../../apps/client/dist/types/app/routes/shared-artifact.js");
const { default: VerifyEmail } = await import("../../apps/client/dist/types/app/routes/verify-email.js");
const { default: Mail } = await import("../../apps/client/dist/types/app/routes/mail.js");
const { default: Youroku } = await import("../../apps/client/dist/types/app/routes/youroku.js");
const { default: Illust } = await import("../../apps/client/dist/types/app/routes/illust.js");
const { default: Nurie } = await import("../../apps/client/dist/types/app/routes/nurie.js");
const { default: Geki } = await import("../../apps/client/dist/types/app/routes/geki.js");
const { default: Seisaku } = await import("../../apps/client/dist/types/app/routes/seisaku.js");
const { default: Kotoba } = await import("../../apps/client/dist/types/app/routes/kotoba.js");
const { default: Otayori } = await import("../../apps/client/dist/types/app/routes/otayori.js");
const { default: Denwa } = await import("../../apps/client/dist/types/app/routes/denwa.js");
const { default: Hiyari } = await import("../../apps/client/dist/types/app/routes/hiyari.js");
const { default: Asobi } = await import("../../apps/client/dist/types/app/routes/asobi.js");
const { default: Hattatsu } = await import("../../apps/client/dist/types/app/routes/hattatsu.js");
const { default: Ehon } = await import("../../apps/client/dist/types/app/routes/ehon.js");
const COMPOSE_ROUTES = { mail: Mail, youroku: Youroku, illust: Illust, nurie: Nurie, geki: Geki, seisaku: Seisaku, kotoba: Kotoba, otayori: Otayori, denwa: Denwa, hiyari: Hiyari, asobi: Asobi, hattatsu: Hattatsu, ehon: Ehon };

const htmlWritersOnPrototype = UNRECORDED_HTML_WRITERS.filter((name) => name in window.Element.prototype);
if (htmlWritersOnPrototype.length > 0) throw new Error(`min-dom の Element に ${htmlWritersOnPrototype.join("・")} がある。HTML の差し込みを数える前提が崩れた`);

async function render(Screen, url, isReady, options = {}) {
  const view = await renderRoute(Screen, url, isReady, { attempts: SETTLE_ATTEMPTS, ...options });
  if (!view.ready) {
    const text = view.container.textContent.slice(0, 300);
    view.unmount();
    throw new Error(`${url} が表示されない: ${text}`);
  }
  return view;
}

const settled = (condition) => waitUntil(condition, { attempts: SETTLE_ATTEMPTS });

async function dispatch(element, type) {
  await act(async () => { element.dispatchEvent(new MinEvent(type, { bubbles: true })); });
}

async function fill(element, value) {
  await act(async () => { enterValue(element, value); });
}

function describedBy(section, button) {
  const ids = button?.getAttribute("aria-describedby") ?? null;
  if (ids === null) return null;
  return ids.trim().split(/\s+/u).map((id) => {
    const target = byId(section, id);
    return target === undefined ? `missing:${id}` : (target.getAttribute("class") ?? id);
  }).join(" ");
}

function buttonNamed(container, name) {
  return buttonsNamed(container, name)[0];
}

function contentArea(container) {
  return findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-labelledby") === "shared-artifact-content-title")[0];
}

function ownText(element) {
  return element.childNodes.filter((node) => node.nodeType === 3).map((node) => node.textContent).join("");
}

function isFixedIconMarkup(markup) {
  return ICON_MARKUPS.has(markup.replace(/^<svg [^>]*>/u, (open) => open.replace(/\b(width|height)="\d+"/gu, '$1="64"')));
}

function htmlWrites(container) {
  const recorded = findAll(container, () => true).flatMap((node) => node.writtenHtml).filter((markup) => !isFixedIconMarkup(markup)).length;
  const unrecorded = findAll(container, (node) => UNRECORDED_HTML_WRITERS.some((name) => Object.hasOwn(node, name))).length;
  return recorded + unrecorded;
}

const screens = {
  async "shared-view"({ shareId, organizationId, fields }) {
    const view = await render(SharedArtifact, `/shared/${shareId}?organizationId=${organizationId}`, (container) => {
      const area = contentArea(container);
      return area !== undefined && findAll(area, (node) => node.tagName === "DD").length > 0;
    }, { path: "/shared/:shareId" });
    try {
      const area = contentArea(view.container);
      const values = findAll(area, (node) => node.tagName === "DD");
      return {
        shownAsText: fields.every((value) => values.some((node) => node.textContent === value)),
        injectedHtml: htmlWrites(view.container),
        elementsFromContent: values.flatMap((value) => findAll(value, () => true)).map((node) => node.tagName),
        linksInContent: findAll(area, () => true)
          .flatMap((node) => LINK_ATTRIBUTES.map((name) => node.getAttribute(name)).filter((value) => value !== null)),
      };
    } finally {
      view.unmount();
    }
  },

  async "verify-email"({ token, returnTo }) {
    const query = new URLSearchParams({ token, returnTo });
    const confirm = "メールアドレスを確認する";
    const view = await render(VerifyEmail, `/verify-email?${query}`, (container) => buttonNamed(container, confirm) !== undefined);
    try {
      await dispatch(buttonNamed(view.container, confirm), "click");
      const loginLink = () => findAll(view.container, (node) => node.tagName === "A" && node.textContent === "ログインへ進む");
      const shown = await settled(() => loginLink().length === 1);
      return { linkHref: shown ? loginLink()[0].getAttribute("href") : null };
    } finally {
      view.unmount();
    }
  },

  async "compose-privacy"({ screen, fields, sensitive }) {
    const path = `/ai/${screen}`;
    const privacyTitle = `${screen}-privacy-title`;
    const view = await render(COMPOSE_ROUTES[screen], path, (container) => buttonNamed(container, "確認へ進む") !== undefined);
    try {
      for (const [id, value] of Object.entries(fields)) {
        const field = byId(view.container, id);
        if (field === undefined) throw new Error(`${screen} の画面に #${id} がない`);
        await fill(field, value);
      }
      await dispatch(buttonNamed(view.container, "確認へ進む"), "click");
      const privacySection = () => findAll(view.container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-labelledby") === privacyTitle)[0];
      const privacyStep = await settled(() => privacySection() !== undefined && byId(view.container, privacyTitle) !== undefined);
      if (!privacyStep) return { privacyStep, hints: null, rawShown: null, describedBy: null };
      const section = privacySection();
      const sectionText = section.textContent;
      const hintArea = findAll(section, (node) => node.getAttribute("class") === "compose-privacy-hints")[0];
      return {
        privacyStep,
        hints: hintArea === undefined ? [] : findAll(hintArea, (node) => node.tagName === "LI").map(ownText),
        rawShown: sensitive.filter((value) => sectionText.includes(value)).length,
        describedBy: describedBy(section, buttonNamed(section, "確認して続ける")),
      };
    } finally {
      view.unmount();
    }
  },
};

parentPort.on("message", async (message) => {
  if (message.type === "fetch-result") {
    const pending = pendingFetches.get(message.id);
    pendingFetches.delete(message.id);
    if (message.error !== undefined) pending.reject(new TypeError(message.error));
    else pending.resolve(message);
    return;
  }
  currentScreenId = message.id;
  let result;
  try {
    result = { observed: await screens[message.screen](message.payload) };
  } catch (error) {
    result = { error: error.stack ?? String(error) };
  }
  const drained = await waitUntil(() => pendingFetches.size === 0, { attempts: SETTLE_ATTEMPTS });
  if (!drained) result = { error: `画面を閉じた後も ${pendingFetches.size} 件の要求が返っていない` };
  currentScreenId = null;
  parentPort.postMessage({ type: "screen-result", id: message.id, ...result });
});
