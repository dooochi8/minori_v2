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
const { canManageAnyGarden } = await import("../apps/client/dist/types/app/garden-model.js");

const user = { name: "保育 花子", email: "hanako@example.test" };

function ready(...roles) {
  return {
    kind: "ready",
    gardens: roles.map((role, index) => ({ id: `garden-${index}`, name: `園${index}`, slug: `garden-${index}`, role })),
    selectedGardenId: "garden-0",
  };
}

function render(gardens) {
  return renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(AppFrame, { active: "home", user, gardens }, createElement("p", null, "本文")),
  ));
}

function managementLinks(html) {
  return html.match(/<a [^>]*href="\/members"/gu)?.length ?? 0;
}

test("職員だけの利用者には、ナビの「園の管理」をデスクトップとモバイルのどちらにも出さない", () => {
  const html = render(ready("member"));
  assert.equal(managementLinks(html), 0);
  assert.doesNotMatch(html, /園の管理/u);
  for (const path of ["/", "/runs", "/shared", "/settings"]) {
    assert.ok((html.match(new RegExp(`<a [^>]*href="${path}"`, "gu")) ?? []).length >= 2, path);
  }
});

test("園長か副管理者として所属する園があれば、ナビの「園の管理」をデスクトップとモバイルの両方に出す", () => {
  for (const roles of [["owner"], ["admin"], ["member", "owner"], ["member", "admin"]]) {
    assert.equal(managementLinks(render(ready(...roles))), 2, roles.join(","));
  }
});

test("園情報が確定するまでは、ナビの「園の管理」を出さない", () => {
  for (const gardens of [
    { kind: "loading" },
    { kind: "unconnected" },
    { kind: "empty" },
    { kind: "failed", message: "取得できません" },
  ]) {
    assert.equal(managementLinks(render(gardens)), 0, gardens.kind);
  }
});

test("園の管理権限は、所属する園のどれかで園長か副管理者のときだけ持つ", () => {
  assert.equal(canManageAnyGarden(ready("member")), false);
  assert.equal(canManageAnyGarden(ready("member", "member")), false);
  assert.equal(canManageAnyGarden(ready("owner")), true);
  assert.equal(canManageAnyGarden(ready("admin")), true);
  assert.equal(canManageAnyGarden(ready("member", "admin")), true);
  assert.equal(canManageAnyGarden({ kind: "loading" }), false);
  assert.equal(canManageAnyGarden({ kind: "empty" }), false);
});
