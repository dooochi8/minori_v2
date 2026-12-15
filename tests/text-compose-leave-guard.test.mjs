import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { act, createElement, useReducer } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { createMemoryRouter, RouterProvider } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { useGekiNavigationGuard } = await import("../apps/client/dist/types/app/geki-compose/navigation-guard.js");
const { useSeisakuNavigationGuard } = await import("../apps/client/dist/types/app/seisaku-compose/navigation-guard.js");
const { useYourokuNavigationGuard } = await import("../apps/client/dist/types/app/youroku-compose/navigation-guard.js");

const SELECTED_GARDEN = "garden-a";
const OTHER_GARDEN = "garden-b";
const ACCEPTED_RUN = "run-accepted";

function plannedRunPush(world) {
  return (current, next) => world.acceptedRunId !== null && current.pathname === next.pathname
    && new URLSearchParams(next.search).get("runId") === world.acceptedRunId;
}

const screens = [
  {
    name: "geki",
    pathname: "/ai/geki",
    plannedPush: true,
    useGuard: (world) => useGekiNavigationGuard({
      hasInput: world.input,
      selectedGardenId: SELECTED_GARDEN,
      onSelectGarden: (gardenId) => world.log.push(`select:${gardenId}`),
      isPlannedRunPush: plannedRunPush(world),
      onDiscard: () => world.log.push("discard"),
    }),
  },
  {
    name: "seisaku",
    pathname: "/ai/seisaku",
    plannedPush: true,
    useGuard: (world) => useSeisakuNavigationGuard({
      hasUnsavedWork: world.input,
      selectedGardenId: SELECTED_GARDEN,
      onSelectGarden: (gardenId) => world.log.push(`select:${gardenId}`),
      isNavigationLocked: () => world.operating,
      isPlannedRunPush: plannedRunPush(world),
      onDiscard: () => world.log.push("discard"),
    }),
  },
  {
    name: "youroku",
    pathname: "/ai/youroku",
    plannedPush: false,
    useGuard: (world) => useYourokuNavigationGuard({
      hasUnsavedWork: world.input,
      locked: world.locked,
      canLeave: () => !world.operating,
      selectedGardenId: SELECTED_GARDEN,
      onSelectGarden: (gardenId) => world.log.push(`select:${gardenId}`),
      allowRunChange: (currentSearch, nextSearch, action) => world.allowRunChange(currentSearch, nextSearch, action),
      onDiscard: () => world.log.push("discard"),
    }),
  },
];

const beforeUnloadListeners = new Set();
window.addEventListener = (type, listener) => { if (type === "beforeunload") beforeUnloadListeners.add(listener); };
window.removeEventListener = (type, listener) => { if (type === "beforeunload") beforeUnloadListeners.delete(listener); };

async function mountGuard(screen, worldOverrides = {}) {
  const world = {
    input: false,
    operating: false,
    locked: false,
    acceptedRunId: null,
    allowRunChange: () => false,
    log: [],
    ...worldOverrides,
  };
  const rendered = { guard: null, rerender: () => undefined };
  const report = (guard, rerender) => {
    rendered.guard = guard;
    rendered.rerender = rerender;
  };
  function Screen() {
    const [, bump] = useReducer((count) => count + 1, 0);
    const guard = screen.useGuard(world);
    report(guard, bump);
    return createElement("p", null, String(guard.pending));
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = createMemoryRouter([{ path: "*", Component: Screen }], {
    initialEntries: [`${screen.pathname}?runId=run-1&organizationId=${SELECTED_GARDEN}`],
  });
  await act(async () => { root.render(createElement(RouterProvider, { router })); });
  return {
    world,
    get pending() { return rendered.guard.pending; },
    location: () => `${router.state.location.pathname}${router.state.location.search}`,
    async navigate(to, options) { await act(async () => { await router.navigate(to, options); }); },
    async run(action) { await act(async () => { action(rendered.guard); }); },
    async update(changes) {
      Object.assign(world, changes);
      await act(async () => { rendered.rerender(); });
    },
    unmount() {
      act(() => { root.unmount(); });
      container.remove();
      router.dispose();
    },
  };
}

for (const screen of screens) {
  const start = `${screen.pathname}?runId=run-1&organizationId=${SELECTED_GARDEN}`;

  test(`${screen.name}: 入力がなければ別の画面へそのまま移動し、離脱の確認を出さない`, async () => {
    const view = await mountGuard(screen);
    await view.navigate("/home");
    assert.equal(view.location(), "/home");
    assert.equal(view.pending, null);
    assert.equal(beforeUnloadListeners.size, 0);
    view.unmount();
  });

  test(`${screen.name}: 入力があれば移動を止め、編集を続けると元の画面に残り、破棄すると入力を捨てて移動する`, async () => {
    const view = await mountGuard(screen, { input: true });
    assert.equal(beforeUnloadListeners.size, 1);
    await view.navigate("/home");
    assert.equal(view.pending, "navigation");
    await view.run((guard) => guard.stay());
    assert.equal(view.pending, null);
    assert.equal(view.location(), start);
    assert.deepEqual(view.world.log, []);

    await view.navigate("/home");
    await view.run((guard) => guard.leave());
    assert.equal(view.location(), "/home");
    assert.deepEqual(view.world.log, ["discard"]);
    view.unmount();
    assert.equal(beforeUnloadListeners.size, 0);
  });

  test(`${screen.name}: 入力があっても、run と園が同じままの query の変更は止めない`, async () => {
    const view = await mountGuard(screen, { input: true });
    await view.navigate(`${start}&tab=result`);
    assert.equal(view.pending, null);
    assert.equal(view.location(), `${start}&tab=result`);
    view.unmount();
  });

  test(`${screen.name}: 入力がなければ園をすぐ切り替え、同じ園を選び直しても何もしない`, async () => {
    const view = await mountGuard(screen);
    await view.run((guard) => guard.chooseGarden(SELECTED_GARDEN));
    assert.deepEqual(view.world.log, []);
    await view.run((guard) => guard.chooseGarden(OTHER_GARDEN));
    assert.equal(view.pending, null);
    assert.deepEqual(view.world.log, [`select:${OTHER_GARDEN}`]);
    view.unmount();
  });

  test(`${screen.name}: 入力があれば園の切替を保留し、破棄すると入力を捨ててから切り替え、続く URL の書き換えは止めない`, async () => {
    const view = await mountGuard(screen, { input: true });
    await view.run((guard) => guard.chooseGarden(OTHER_GARDEN));
    assert.equal(view.pending, "garden");
    await view.run((guard) => guard.stay());
    assert.equal(view.pending, null);
    assert.deepEqual(view.world.log, []);

    await view.run((guard) => guard.chooseGarden(OTHER_GARDEN));
    await view.run((guard) => guard.leave());
    assert.deepEqual(view.world.log, ["discard", `select:${OTHER_GARDEN}`]);
    await view.navigate(screen.pathname);
    assert.equal(view.pending, null);
    assert.equal(view.location(), screen.pathname);
    view.unmount();
  });

  if (screen.plannedPush) {
    test(`${screen.name}: 受付済みの run へ移る PUSH は止めず、同じ移動でも REPLACE なら止める`, async () => {
      const view = await mountGuard(screen, { input: true, acceptedRunId: ACCEPTED_RUN });
      const accepted = `${screen.pathname}?runId=${ACCEPTED_RUN}&organizationId=${SELECTED_GARDEN}`;
      await view.navigate(accepted, { replace: true });
      assert.equal(view.pending, "navigation");
      await view.run((guard) => guard.stay());
      await view.navigate(accepted);
      assert.equal(view.pending, null);
      assert.equal(view.location(), accepted);
      view.unmount();
    });
  }
}

test("seisaku: 保存・復元の操作中は、入力がなくても移動と園の切替を止め、破棄を受け付けない", async () => {
  const seisaku = screens.find((screen) => screen.name === "seisaku");
  const view = await mountGuard(seisaku, { operating: true });
  assert.equal(beforeUnloadListeners.size, 0);
  await view.navigate("/home");
  assert.equal(view.pending, "navigation");
  await view.run((guard) => guard.leave());
  assert.equal(view.pending, "navigation");
  assert.deepEqual(view.world.log, []);
  await view.run((guard) => guard.stay());

  await view.run((guard) => guard.chooseGarden(OTHER_GARDEN));
  assert.equal(view.pending, "garden");
  await view.run((guard) => guard.leave());
  assert.equal(view.pending, "garden");
  assert.deepEqual(view.world.log, []);

  await view.update({ operating: false });
  await view.run((guard) => guard.leave());
  assert.equal(view.pending, null);
  assert.deepEqual(view.world.log, ["discard", `select:${OTHER_GARDEN}`]);
  view.unmount();
});

test("youroku: locked の間は入力がなくても移動を止め、canLeave が偽の間は破棄も園の切替も受け付けない", async () => {
  const youroku = screens.find((screen) => screen.name === "youroku");
  const view = await mountGuard(youroku, { locked: true, operating: true });
  assert.equal(beforeUnloadListeners.size, 0);
  await view.navigate("/home");
  assert.equal(view.pending, "navigation");
  await view.run((guard) => guard.leave());
  assert.equal(view.pending, "navigation");
  assert.deepEqual(view.world.log, []);
  await view.run((guard) => guard.stay());

  await view.run((guard) => guard.chooseGarden(OTHER_GARDEN));
  assert.equal(view.pending, "garden");
  await view.run((guard) => guard.leave());
  assert.deepEqual(view.world.log, []);

  await view.update({ operating: false });
  await view.run((guard) => guard.leave());
  assert.deepEqual(view.world.log, ["discard", `select:${OTHER_GARDEN}`]);
  view.unmount();
});

test("youroku: locked でも canLeave が真なら園をすぐ切り替え、続く URL の書き換えは止めない", async () => {
  const youroku = screens.find((screen) => screen.name === "youroku");
  const view = await mountGuard(youroku, { locked: true });
  await view.run((guard) => guard.chooseGarden(OTHER_GARDEN));
  assert.equal(view.pending, null);
  assert.deepEqual(view.world.log, [`select:${OTHER_GARDEN}`]);
  await view.navigate(youroku.pathname);
  assert.equal(view.pending, null);
  assert.equal(view.location(), youroku.pathname);
  view.unmount();
});

test("youroku: 同じ pathname で allowRunChange が許す run の切替は止めず、pathname が変わる移動には allowRunChange を使わない", async () => {
  const youroku = screens.find((screen) => screen.name === "youroku");
  const seen = [];
  const view = await mountGuard(youroku, {
    input: true,
    allowRunChange: (currentSearch, nextSearch, action) => {
      seen.push([currentSearch, nextSearch, action]);
      return true;
    },
  });
  const nextRun = `${youroku.pathname}?runId=run-2&organizationId=${SELECTED_GARDEN}`;
  await view.navigate(nextRun);
  assert.equal(view.pending, null);
  assert.equal(view.location(), nextRun);
  assert.deepEqual(seen, [[`?runId=run-1&organizationId=${SELECTED_GARDEN}`, `?runId=run-2&organizationId=${SELECTED_GARDEN}`, "PUSH"]]);

  await view.navigate("/home");
  assert.equal(view.pending, "navigation");
  assert.equal(seen.length, 1);
  view.unmount();
});
