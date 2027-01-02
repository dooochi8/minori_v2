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
const { MemoryRouter } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { AppFrame } = await import("../apps/client/dist/types/app/app-shell.js");

let userSequence = 0;
function newUser() {
  userSequence += 1;
  return { id: `user-${userSequence}`, name: "保育 花子", email: "hanako@example.test" };
}

function ready(...roles) {
  return {
    kind: "ready",
    gardens: roles.map((role, index) => ({ id: `garden-${index}`, name: `園${index}`, slug: `garden-${index}`, role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } })),
    selectedGardenId: "garden-0",
  };
}

function render(gardenState, user = newUser()) {
  return renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(AppFrame, { active: "home", user, gardenState }, createElement("p", null, "本文")),
  ));
}

function managementLinks(html) {
  return html.match(/<a [^>]*href="\/members"/gu)?.length ?? 0;
}

test("職員だけの利用者には、ナビの「園の管理」をデスクトップとモバイルのどちらにも出さない", () => {
  const html = render(ready("member"));
  assert.equal(managementLinks(html), 0);
  assert.doesNotMatch(html, /園の管理/u);
  for (const path of ["/", "/runs\\?organizationId=[^\"]+", "/shared", "/settings"]) {
    assert.ok((html.match(new RegExp(`<a [^>]*href="${path}"`, "gu")) ?? []).length >= 2, path);
  }
});

test("園長か副管理者として所属する園があれば、ナビの「園の管理」をデスクトップとモバイルの両方に出す", () => {
  for (const roles of [["owner"], ["admin"], ["member", "owner"], ["member", "admin"]]) {
    assert.equal(managementLinks(render(ready(...roles))), 2, roles.join(","));
  }
});

test("初めて園情報を取得している間と取得に失敗したときは、ナビの「園の管理」を出さない", () => {
  for (const gardenState of [
    { kind: "loading" },
    { kind: "failed", message: "取得できません" },
  ]) {
    assert.equal(managementLinks(render(gardenState)), 0, gardenState.kind);
  }
});

test("園がない利用者には、ナビの「園の管理」を出さない", () => {
  assert.equal(managementLinks(render({ kind: "empty" })), 0);
});

test("画面を移って園情報を取り直している間は、同じ利用者の直前の判定でナビの「園の管理」を出し分ける", () => {
  const owner = newUser();
  assert.equal(managementLinks(render(ready("owner"), owner)), 2);
  assert.equal(managementLinks(render({ kind: "loading" }, owner)), 2);
  assert.equal(managementLinks(render({ kind: "failed", message: "取得できません" }, owner)), 2);

  const staff = newUser();
  assert.equal(managementLinks(render(ready("member"), staff)), 0);
  assert.equal(managementLinks(render({ kind: "loading" }, staff)), 0);

  assert.equal(managementLinks(render({ kind: "loading" }, newUser())), 0);
});

test("役割が変わったら、次に園情報を取得した時点の判定に合わせる", () => {
  const user = newUser();
  assert.equal(managementLinks(render(ready("owner"), user)), 2);
  assert.equal(managementLinks(render(ready("member"), user)), 0);
  assert.equal(managementLinks(render({ kind: "loading" }, user)), 0);
});

test("園情報を取得している間だけ、デスクトップとモバイルのナビを読み込み中として示す", () => {
  const navigationsBusy = (html, value) => html.match(new RegExp(`<nav [^>]*aria-busy="${value}"`, "gu"))?.length ?? 0;
  for (const [gardenState, busy] of [
    [{ kind: "loading" }, 2],
    [ready("owner"), 0],
    [ready("member"), 0],
    [{ kind: "empty" }, 0],
    [{ kind: "failed", message: "取得できません" }, 0],
    [{ kind: "unconnected" }, 0],
  ]) {
    const html = render(gardenState);
    assert.equal(navigationsBusy(html, "true"), busy, gardenState.kind);
    assert.equal(navigationsBusy(html, "false"), 2 - busy, gardenState.kind);
  }
});
