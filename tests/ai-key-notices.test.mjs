import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
window.history = { replaceState() {} };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const routeModules = {
  mail: await import("../apps/client/dist/types/app/routes/mail.js"),
  seisaku: await import("../apps/client/dist/types/app/routes/seisaku.js"),
  youroku: await import("../apps/client/dist/types/app/routes/youroku.js"),
  geki: await import("../apps/client/dist/types/app/routes/geki.js"),
  nurie: await import("../apps/client/dist/types/app/routes/nurie.js"),
  illust: await import("../apps/client/dist/types/app/routes/illust.js"),
};
const { default: Home } = await import("../apps/client/dist/types/app/routes/home.js");

const ALL = Object.keys(routeModules);
const NOTICE = "園のAIの設定が必要です。";
const SETTINGS = "/settings#ai-keys";

function organizations(role, blockedFeatureIds, failingProviders = []) {
  return { userId: "user-1", organizations: [{ id: "garden-1", name: "ひまわり園", slug: "himawari", role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds, failingProviders } }] };
}
const features = async (url) => url.includes("/api/v1/features") ? Response.json(ALL.map((id) => ({ id, name: id, available: true, ui_type: "form" }))) : undefined;
const gardenShown = (container) => container.textContent.includes("ひまわり園");
const settingsLinks = (container) => findAll(container, (node) => node.tagName === "A" && node.getAttribute("href") === SETTINGS);
const inputs = (container) => findAll(container, (node) => node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.tagName === "SELECT");

for (const feature of ALL) {
  test(`${feature} の作成画面は、園のキーが使えなければ入力を始める前に伝え、入力欄は残す`, async () => {
    const Screen = routeModules[feature].default;
    const open = async (role, blocked, isReady) => renderSignedInRoute(Screen, `/ai/${feature}`, organizations(role, blocked), isReady, { respond: features });
    const owner = await open("owner", [feature], (container) => container.textContent.includes(NOTICE));
    try {
      assert.ok(owner.ready, owner.container.textContent.slice(0, 500));
      assert.equal(owner.container.textContent.split(NOTICE).length, 2, "同じ案内を2つ出さない");
      assert.equal(settingsLinks(owner.container).length, 1);
      assert.ok(inputs(owner.container).length > 1);
    } finally {
      owner.unmount();
    }
    const member = await open("member", [feature], (container) => container.textContent.includes(NOTICE));
    try {
      assert.ok(member.ready);
      assert.match(member.container.textContent, /園長（管理者）に「設定の画面で、AIのAPIキーを確かめてほしい」と伝えてください。/u);
      assert.deepEqual(settingsLinks(member.container), []);
    } finally {
      member.unmount();
    }
    const other = await open("owner", ALL.filter((id) => id !== feature), gardenShown);
    try {
      assert.ok(other.ready);
      assert.doesNotMatch(other.container.textContent, /園のAIの設定が必要です。/u);
    } finally {
      other.unmount();
    }
  });
}

test("ホームは、キーの設定が要る園長にだけ設定への入口を出す", async () => {
  const open = (role, blocked, failing) => renderSignedInRoute(Home, "/", organizations(role, blocked, failing), (container) => /園のAIの設定/u.test(container.textContent), { respond: features });
  for (const [role, blocked, failing, links] of [["owner", ["mail"], [], 1], ["owner", [], ["anthropic"], 1], ["member", ["mail"], [], 0]]) {
    const home = await open(role, blocked, failing);
    try {
      assert.ok(home.ready, `${role}: ${home.container.textContent.slice(0, 500)}`);
      assert.equal(settingsLinks(home.container).length, links, role);
    } finally {
      home.unmount();
    }
  }
});
