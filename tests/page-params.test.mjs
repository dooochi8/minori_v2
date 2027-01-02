import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";
import { GARDEN, USER, organizations, textAppServer } from "./helpers/text-app-server.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderRoute, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { withExternalAiConsent } = await import("./helpers/external-ai-consent.mjs");
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { GenerationProgress } = await import("../apps/client/dist/types/app/generation-progress.js");
const { usePageParams } = await import("../apps/client/dist/types/app/platform/use-page-params.js");
const { useTextGeneration } = await import("../apps/client/dist/types/app/text-generation/hooks.js");
const { useImageGeneration } = await import("../apps/client/dist/types/app/image-generation/hooks.js");

const CLIENT = new URL("../apps/client/", import.meta.url);
const WRAPPER = "app/platform/use-page-params.ts";

test("画面の ? 以降は usePageParams で扱い、react-router の useSearchParams を直接使わない", () => {
  const users = globSync("app/**/*.{ts,tsx}", { cwd: CLIENT }).filter((file) => readFileSync(new URL(file, CLIENT), "utf8").includes("useSearchParams"));
  assert.deepEqual(users, [WRAPPER], "useSearchParams で ? 以降を変えると、何も書かないかぎり画面の位置が一番上へ戻る。usePageParams なら scroll を書かないと型で落ちる");
});

async function openParams(url) {
  const seen = {};
  const observe = ([params, setParams]) => Object.assign(seen, { params, setParams });
  function Screen() {
    observe(usePageParams());
    return null;
  }
  const view = await renderRoute(Screen, url, () => seen.params !== undefined);
  const move = (update, options) => act(async () => { seen.setParams(update, options); });
  return { ...view, seen, move };
}

const chosen = (name, value) => (previous) => { const next = new URLSearchParams(previous); next.set(name, value); return next; };

test("位置を保つ移動か、一番上へ戻す移動かを、書いたとおりにルーターへ渡す", async () => {
  const { router, seen, move, unmount } = await openParams("/ai/mail?a=1");
  try {
    await move(chosen("runId", "run-1"), { scroll: "keep" });
    assert.equal(router.state.location.search, "?a=1&runId=run-1");
    assert.equal(seen.params.get("runId"), "run-1");
    assert.deepEqual([router.state.preventScrollReset, router.state.historyAction], [true, "PUSH"]);
    await move(chosen("runId", "run-2"), { scroll: "keep", replace: true });
    assert.deepEqual([router.state.preventScrollReset, router.state.historyAction], [true, "REPLACE"]);
    await move(chosen("runId", "run-3"), { scroll: "top" });
    assert.deepEqual([router.state.preventScrollReset, router.state.historyAction], [false, "PUSH"]);
  } finally {
    unmount();
  }
});

const GENERATIONS = { mail: useTextGeneration, nurie: useImageGeneration };
const RUNNING = { status: "running", settlement_status: "not_started", outcome: null, artifact_ids: [], result: null, updated_at: "2026-12-30T00:00:00.000Z", input: null };

async function openGeneration(featureId, search, runOverrides, opened = search === "" ? "idle" : "ready") {
  const server = textAppServer(featureId, {});
  server.runOverrides = runOverrides;
  const accepting = Promise.withResolvers();
  const answering = Promise.withResolvers();
  server.intercept = async ({ method, path }) => {
    if (path.endsWith("/events")) return new Promise(() => {});
    if (method === "POST") await accepting.promise;
    else if (path === "/ai-runs/run-1") return answering.promise;
    return undefined;
  };
  const seen = { moves: [], shown: [] };
  const observe = (generation) => {
    const { state, generating, submittedHere } = generation;
    seen.shown.push({ state: state.kind, generating, submittedHere });
    seen.generation = generation;
  };
  const useGeneration = GENERATIONS[featureId];
  function Screen() {
    observe(useGeneration({ organizationId: GARDEN, userId: USER, featureId, gardenStop: null, onGardenStopped: () => {} }));
    return null;
  }
  const view = await renderSignedInRoute(withExternalAiConsent(Screen), `/ai/${featureId}${search}`, organizations(), () => seen.generation?.availability === "available" && seen.generation.state.kind === opened, { respond: server.respond });
  assert.ok(view.ready, JSON.stringify(seen.shown.at(-1)));
  view.router.subscribe(({ location, preventScrollReset }) => { seen.moves.push({ search: location.search, preventScrollReset }); });
  const reach = async (kind) => assert.ok(await waitUntil(() => seen.generation.state.kind === kind), `${kind}: ${JSON.stringify(seen.generation.state)}`);
  return { ...view, seen, reach, accept: accepting.resolve, answer: answering.resolve };
}

for (const featureId of Object.keys(GENERATIONS)) {
  test(`${featureId}: 受け付けた生成の URL に替えても画面の位置を変えず、最初の状態が届くまで「作っています」を消さない`, async () => {
    const { seen, accept, answer, reach, unmount } = await openGeneration(featureId, "", RUNNING);
    try {
      await act(async () => { void seen.generation.submit({}); });
      await reach("submitting");
      accept();
      await reach("loading");
      answer();
      await reach("ready");
      assert.deepEqual(new Set(seen.moves.filter(({ search }) => search.includes("runId=run-1")).map(({ preventScrollReset }) => preventScrollReset)), new Set([true]));
      const pressed = seen.shown.slice(seen.shown.findIndex(({ state }) => state === "submitting"));
      assert.deepEqual(pressed.filter(({ generating }) => !generating), []);
      assert.deepEqual(pressed.filter(({ state, submittedHere }) => submittedHere !== (state !== "ready")), []);
    } finally {
      unmount();
    }
  });

  test(`${featureId}: 途中の実行を開き直したときは「作っています」を出すが、この画面で始めた生成としては扱わない`, async () => {
    const { seen, unmount } = await openGeneration(featureId, `?runId=run-9&organizationId=${GARDEN}`, RUNNING);
    try {
      assert.equal(seen.shown.at(-1).generating, true);
      assert.deepEqual(seen.shown.filter(({ state, generating, submittedHere }) => submittedHere || generating !== (state === "ready")), []);
    } finally {
      unmount();
    }
  });
}

test("mail: 受け付けたあと状態を取れず確かめ直すときは、この画面で始めた生成として扱わず、画面を動かさない", async () => {
  const { seen, accept, answer, reach, unmount } = await openGeneration("mail", "", RUNNING);
  try {
    await act(async () => { void seen.generation.submit({}); });
    accept();
    answer(new Response("unavailable", { status: 503 }));
    await reach("observation_failed");
    seen.shown.length = 0;
    await act(async () => { seen.generation.retryObservation(); });
    await reach("observation_failed");
    assert.deepEqual(new Set(seen.shown.map(({ state }) => state)), new Set(["loading", "observation_failed"]));
    assert.deepEqual(seen.shown.filter(({ generating, submittedHere }) => generating || submittedHere), []);
  } finally {
    unmount();
  }
});

test("mail: 確かめられない受付の記録を破棄して途中の実行へ戻るときは、この画面で始めた生成として扱わない", async () => {
  const receiptKey = JSON.stringify(["text-pending", "mail", GARDEN, USER]);
  window.sessionStorage.setItem(receiptKey, "earlier-receipt");
  const { seen, reach, unmount } = await openGeneration("mail", `?runId=run-9&organizationId=${GARDEN}`, RUNNING, "acceptance_unknown");
  try {
    seen.shown.length = 0;
    await act(async () => { assert.equal(seen.generation.discardUnknown(), true); });
    await reach("ready");
    assert.deepEqual(new Set(seen.shown.map(({ state }) => state)), new Set(["loading", "ready"]));
    assert.deepEqual(seen.shown.filter(({ submittedHere }) => submittedHere), []);
  } finally {
    unmount();
    window.sessionStorage.removeItem(receiptKey);
  }
});

test("「作っています」は、この画面で始めたときだけ見えるところまで動かし、開き直しでは画面を動かさない", async () => {
  for (const [reveal, moved] of [[true, ["generation-progress"]], [false, []]]) {
    document.scrolledIntoView = [];
    const view = await renderRoute(() => createElement(GenerationProgress, { making: "image", reveal }), "/ai/nurie", (container) => container.textContent.includes("画像を作っています"));
    view.unmount();
    assert.deepEqual(document.scrolledIntoView.map(({ element }) => element.getAttribute("class")), moved);
  }
});
