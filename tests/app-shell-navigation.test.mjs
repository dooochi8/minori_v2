import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];

const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { MemoryRouter, RouterProvider, createMemoryRouter } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { AppFrame } = await import("../apps/client/dist/types/app/app-shell.js");
const { navItems, navOriginState, navPillOffset, readNavOrigin } = await import("../apps/client/dist/types/app/app-navigation.js");

const OWNER_GARDENS = {
  kind: "ready",
  gardens: [{ id: "garden-0", name: "園0", slug: "garden-0", role: "owner" }],
  selectedGardenId: "garden-0",
};
const LABELS = ["ホーム", "園の管理", "AI結果", "園の共有", "設定"];
const OLD_GLYPHS = /[⌂♧▤✦⚙]/u;

let userSequence = 0;
function render(active) {
  userSequence += 1;
  const user = { id: `nav-user-${userSequence}`, name: "保育 花子", email: "hanako@example.test" };
  return renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(AppFrame, { active, user, gardenState: OWNER_GARDENS }, createElement("p", null, "本文")),
  ));
}

async function renderAfterNavigation(active, to, state) {
  userSequence += 1;
  const user = { id: `nav-user-${userSequence}`, name: "保育 花子", email: "hanako@example.test" };
  const frame = createElement(AppFrame, { active, user, gardenState: OWNER_GARDENS }, createElement("p", null, "本文"));
  const router = createMemoryRouter([{ path: "*", element: frame }], { initialEntries: ["/settings"] });
  await router.navigate(to, { state });
  const html = renderToStaticMarkup(createElement(RouterProvider, { router }));
  router.dispose();
  return html;
}

function slidingLinks(html) {
  return [...html.matchAll(/<a [^>]*data-nav-slide[^>]*>/gu)].map(([tag]) => /--nav-pill-from:\s*(-?\d+)/u.exec(tag)?.[1]);
}

function navigation(html, label) {
  const start = html.indexOf(`aria-label="${label}"`);
  assert.ok(start >= 0, `${label} がない`);
  return html.slice(start, html.indexOf("</nav>", start));
}

function links(nav) {
  return [...nav.matchAll(/<a ([^>]*)>(.*?)<\/a>/gu)].map(([, attributes, body]) => ({
    href: /href="([^"]*)"/u.exec(attributes)?.[1],
    current: /aria-current="page"/u.test(attributes),
    text: body.replace(/<[^>]+>/gu, ""),
    body,
  }));
}

test("PC とモバイルのナビは同じ順の同じ行き先を持ち、名前は文字だけで、記号は aria-hidden の SVG にする", () => {
  const html = render("runs");
  for (const label of ["メインナビゲーション", "モバイルナビゲーション"]) {
    const items = links(navigation(html, label));
    assert.deepEqual(items.map(({ text }) => text), LABELS, label);
    assert.deepEqual(items.map(({ href }) => href), ["/", "/members", "/runs", "/shared", "/settings"], label);
    for (const { body } of items) {
      assert.match(body, /^<svg [^>]*aria-hidden="true"[^>]*focusable="false"/u, label);
    }
  }
  assert.doesNotMatch(html, OLD_GLYPHS);
});

test("現在地は両方のナビで1つだけ aria-current になり、ナビ外の画面ではどれも現在地にしない", () => {
  for (const [active, href] of [["home", "/"], ["members", "/members"], ["runs", "/runs"], ["shared", "/shared"], ["settings", "/settings"]]) {
    const html = render(active);
    for (const label of ["メインナビゲーション", "モバイルナビゲーション"]) {
      assert.deepEqual(links(navigation(html, label)).filter(({ current }) => current).map((item) => item.href), [href], `${active} ${label}`);
    }
  }
  for (const active of ["invitation", "garden-application"]) {
    assert.doesNotMatch(render(active), /aria-current/u, active);
  }
});

test("上部の設定リンクは記号の文字でなく SVG で、読み上げ名は「設定を開く」のまま", () => {
  const html = render("home");
  const settings = /<a [^>]*aria-label="設定を開く"[^>]*>(.*?)<\/a>/u.exec(html);
  assert.ok(settings);
  assert.match(settings[1], /^<svg [^>]*aria-hidden="true"/u);
});

test("ピルは、ナビから移った（PUSH）ときだけ、元の項目からの距離だけ滑る", () => {
  const items = navItems(true);
  assert.equal(navPillOffset({ items, active: "runs", origin: "home", navigationType: "PUSH" }), -2);
  assert.equal(navPillOffset({ items, active: "home", origin: "settings", navigationType: "PUSH" }), 4);
  assert.equal(navPillOffset({ items, active: "runs", origin: "runs", navigationType: "PUSH" }), 0);
  assert.equal(navPillOffset({ items, active: "runs", origin: "home", navigationType: "POP" }), 0, "戻る・進む・再読み込みでは滑らせない");
  assert.equal(navPillOffset({ items, active: "runs", origin: "home", navigationType: "REPLACE" }), 0);
  assert.equal(navPillOffset({ items, active: "runs", origin: null, navigationType: "PUSH" }), 0);
  assert.equal(navPillOffset({ items, active: "invitation", origin: "home", navigationType: "PUSH" }), 0);
  assert.equal(navPillOffset({ items: navItems(false), active: "runs", origin: "members", navigationType: "PUSH" }), 0, "見えない項目からは滑らせない");
  assert.equal(navPillOffset({ items: navItems(false), active: "settings", origin: "home", navigationType: "PUSH" }), -3);
});

test("ナビの移動元は履歴の state からだけ読み、知らない値は捨てる", () => {
  assert.equal(readNavOrigin(navOriginState("shared")), "shared");
  for (const state of [null, undefined, "home", {}, { navOrigin: "ops" }, { navOrigin: 1 }]) {
    assert.equal(readNavOrigin(state), null, JSON.stringify(state));
  }
});

test("園の管理を出せない利用者には、ナビの項目を4つにする", () => {
  assert.deepEqual(navItems(false).map(({ label }) => label), ["ホーム", "AI結果", "園の共有", "設定"]);
  assert.deepEqual(navItems(true).map(({ label }) => label), LABELS);
});

test("ナビのリンクで移った現在地だけ、元の項目からの差をピルの開始位置として両方のナビに渡す", async () => {
  const pushed = await renderAfterNavigation("runs", "/runs", navOriginState("settings"));
  assert.deepEqual(slidingLinks(pushed), ["2", "2"]);
  const withoutOrigin = await renderAfterNavigation("runs", "/runs", null);
  assert.deepEqual(slidingLinks(withoutOrigin), []);
});

test("上部の園の札は、伝えることがある未接続・所属なし・失敗のときだけ出し、読み込み中と園を選べているときは出さない", () => {
  const frame = (gardenState) => {
    userSequence += 1;
    const user = { id: `nav-user-${userSequence}`, name: "保育 花子", email: "hanako@example.test" };
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AppFrame, { active: "home", user, gardenState }, createElement("p", null, "本文"))));
  };
  for (const gardenState of [OWNER_GARDENS, { kind: "loading" }]) {
    const html = frame(gardenState);
    assert.doesNotMatch(html, /garden-status/u, gardenState.kind);
    assert.doesNotMatch(html, /現在選択している園を表示しています|園情報は未接続です/u, gardenState.kind);
  }
  const cases = [
    [{ kind: "unconnected" }, "園情報は未接続です"],
    [{ kind: "empty" }, "所属する園がありません"],
    [{ kind: "failed", message: "取得できません" }, "園情報を表示できません"],
  ];
  for (const [gardenState, label] of cases) {
    const html = frame(gardenState);
    assert.match(html, new RegExp(`class="garden-status garden-status--${gardenState.kind}"`, "u"));
    assert.match(html, new RegExp(`<strong>${label}</strong>`, "u"));
  }
});
