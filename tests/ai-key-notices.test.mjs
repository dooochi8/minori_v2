import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { TEXT_FEATURE_IDS } from "../packages/contracts/dist/index.js";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
window.history = { replaceState() {} };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const routeModules = {
  mail: await import("../apps/client/dist/types/app/routes/mail.js"),
  seisaku: await import("../apps/client/dist/types/app/routes/seisaku.js"),
  youroku: await import("../apps/client/dist/types/app/routes/youroku.js"),
  kotoba: await import("../apps/client/dist/types/app/routes/kotoba.js"),
  otayori: await import("../apps/client/dist/types/app/routes/otayori.js"),
  denwa: await import("../apps/client/dist/types/app/routes/denwa.js"),
  hiyari: await import("../apps/client/dist/types/app/routes/hiyari.js"),
  asobi: await import("../apps/client/dist/types/app/routes/asobi.js"),
  hattatsu: await import("../apps/client/dist/types/app/routes/hattatsu.js"),
  ehon: await import("../apps/client/dist/types/app/routes/ehon.js"),
  geki: await import("../apps/client/dist/types/app/routes/geki.js"),
  nurie: await import("../apps/client/dist/types/app/routes/nurie.js"),
  illust: await import("../apps/client/dist/types/app/routes/illust.js"),
};
const { default: Home } = await import("../apps/client/dist/types/app/routes/home.js");

const ALL = Object.keys(routeModules);
const NOTICE = "園のAIの設定が必要です。";
const SETTINGS = "/settings#ai-keys";

function organizations(role, blockedFeatureIds, failingProviders = [], aiCost = { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false }) {
  return { userId: "user-1", organizations: [{ id: "garden-1", name: "ひまわり園", slug: "himawari", role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds, failingProviders }, aiCost }] };
}
const features = async (url) => url.includes("/api/v1/features") ? Response.json(ALL.map((id) => ({ id, name: id, available: true, ui_type: "form" }))) : undefined;
const gardenShown = (container) => container.textContent.includes("ひまわり園");
const settingsLinks = (container) => findAll(container, (node) => node.tagName === "A" && node.getAttribute("href") === SETTINGS);
const inputs = (container) => findAll(container, (node) => node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.tagName === "SELECT");

test("園のキーの案内は、すべての作成画面で確かめる", () => {
  assert.deepEqual([...ALL].sort(), ["illust", "nurie", ...TEXT_FEATURE_IDS].sort());
});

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

for (const feature of ["nurie", "illust"]) {
  test(`${feature} の作成画面は、止める額に達していれば入力を始める前に伝え、園長には利用状況への入口を出す`, async () => {
    const costNotice = "今月は画像を作れません。";
    const open = (role) => renderSignedInRoute(routeModules[feature].default, `/ai/${feature}`, organizations(role, [], [], { reached: role === "member" ? null : "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: false }),
      (container) => container.textContent.includes(costNotice), { respond: features });
    for (const [role, links, advice] of [["owner", 1, /止める額（10,000円まで）を上げて、次の1枚が収まれば、すぐにまた作れます。/u], ["admin", 0, /急ぐときは園長（管理者）に相談してください。/u], ["member", 0, /急ぐときは園長（管理者）に相談してください。/u]]) {
      const view = await open(role);
      try {
        assert.ok(view.ready, `${role}: ${view.container.textContent.slice(0, 500)}`);
        assert.equal(view.container.textContent.split(costNotice).length, 2, "同じ案内を2つ出さない");
        assert.match(view.container.textContent, advice);
        assert.equal(findAll(view.container, (node) => node.tagName === "A" && node.getAttribute("href") === "/usage#cost-lines").length, links, role);
        assert.ok(inputs(view.container).length > 1);
      } finally {
        view.unmount();
      }
    }
  });
}

test("止まった画像の作成画面で確かめ直すと、作れるようになったことだけを伝え、入力を残す", async () => {
  const cost = (stopLineBelowOneImage) => ({ reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage });
  for (const [stopLineBelowOneImage, notice] of [[false, "今月は画像を作れません。"], [true, "いまの額の設定では、画像を作れません。"]]) {
    let gardens = organizations("owner", [], [], cost(stopLineBelowOneImage));
    const respond = async (url) => url.includes("/api/v1/organizations") ? Response.json(gardens) : features(url);
    const view = await renderSignedInRoute(routeModules.nurie.default, "/ai/nurie", gardens, (container) => container.textContent.includes(notice), { respond });
    try {
      assert.ok(view.ready, view.container.textContent.slice(0, 500));
      assert.equal(/来月1日/u.test(view.container.textContent), !stopLineBelowOneImage);
      const [entered] = inputs(view.container);
      gardens = organizations("owner", []);
      const [button] = findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === "もう一度確かめる");
      await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true })); });
      assert.ok(await waitUntil(() => view.container.textContent.includes("画像の停止が解けました。")), view.container.textContent.slice(0, 500));
      assert.doesNotMatch(view.container.textContent, /園のAIの設定を確認できました/u);
      assert.equal(inputs(view.container)[0], entered);
    } finally {
      view.unmount();
    }
  }
});

test("絵本ソムリエの作成画面は、止める額で止まったら入力を始める前に伝え、使えるようになったら入力を残して伝え直す", async () => {
  const notice = "いまは絵本を探せません。";
  const stopped = (role) => organizations(role, [], [], { reached: "stop", stoppedFeatureIds: ["illust", "nurie", "ehon"], stopLineBelowOneImage: true });
  for (const [role, links, advice] of [["owner", 1, /止める額（10,000円まで）を上げて、次の1回が収まれば、すぐにまた使えます。/u], ["member", 0, /急ぐときは園長（管理者）に相談してください。/u]]) {
    let gardens = stopped(role);
    const respond = async (url) => url.includes("/api/v1/organizations") ? Response.json(gardens) : features(url);
    const view = await renderSignedInRoute(routeModules.ehon.default, "/ai/ehon", gardens, (container) => container.textContent.includes(notice), { respond });
    try {
      assert.ok(view.ready, view.container.textContent.slice(0, 500));
      assert.equal(view.container.textContent.split(notice).length, 2, "同じ案内を2つ出さない");
      assert.match(view.container.textContent, advice);
      assert.doesNotMatch(view.container.textContent, /画像を|次の1枚/u, "画像の案内を出さない");
      assert.equal(findAll(view.container, (node) => node.tagName === "A" && node.getAttribute("href") === "/usage#cost-lines").length, links, role);
      const [entered] = inputs(view.container);
      gardens = organizations(role, []);
      const [button] = findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === "もう一度確かめる");
      await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true })); });
      assert.ok(await waitUntil(() => view.container.textContent.includes("絵本ソムリエの停止が解けました。")), view.container.textContent.slice(0, 500));
      assert.equal(inputs(view.container)[0], entered);
    } finally {
      view.unmount();
    }
  }
});

test("mail の作成画面は、止める額に達していても止まらない", async () => {
  const view = await renderSignedInRoute(routeModules.mail.default, "/ai/mail", organizations("owner", [], [], { reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: false }), gardenShown, { respond: features });
  try {
    assert.ok(view.ready);
    assert.doesNotMatch(view.container.textContent, /作れません|停止中/u);
  } finally {
    view.unmount();
  }
});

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

for (const [feature, field] of [["mail", "TEXTAREA"], ["nurie", "INPUT"]]) {
  test(`${feature} の案内は、入力を残したまま確かめ直せ、済んでいない・取得できない・済んだを分けて伝える`, async () => {
    let gardens = () => Response.json(organizations("member", [feature]));
    let listed = features;
    const respond = async (url) => url.includes("/api/v1/organizations") ? gardens() : listed(url);
    const view = await renderSignedInRoute(routeModules[feature].default, `/ai/${feature}`, organizations("member", [feature]), (container) => container.textContent.includes(NOTICE), { respond });
    try {
      assert.ok(view.ready);
      const [entered] = findAll(view.container, (node) => node.tagName === field);
      const recheck = async (expected) => {
        const [button] = findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === "もう一度確かめる");
        await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true })); });
        assert.ok(await waitUntil(() => view.container.textContent.includes(expected)), `${expected}: ${view.container.textContent.slice(0, 600)}`);
      };
      await recheck("いま確かめましたが、まだ設定が済んでいません。");
      gardens = () => new Response("", { status: 503 });
      await recheck("いまの設定を取得できませんでした。");
      assert.ok(view.container.textContent.includes(NOTICE));
      gardens = () => Response.json(organizations("member", []));
      listed = async (url) => url.includes("/api/v1/features") ? new Response("", { status: 503 }) : undefined;
      await recheck("園のAIの設定を確認できました。");
      assert.ok(!view.container.textContent.includes(NOTICE));
      assert.match(document.activeElement.textContent, /^園のAIの設定を確認できました。/u);
      assert.equal(findAll(view.container, (node) => node.tagName === field)[0], entered, "入力欄を作り直さない");
      assert.ok(await waitUntil(() => !view.container.textContent.includes("AIの設定が必要")), "生成のボタンも使える表示に戻す");
    } finally {
      view.unmount();
    }
  });
}

test("確かめ直した結果が運営の一時停止なら、案内を消しても、使えるようになったとは伝えない", async () => {
  let gardens = organizations("member", ["mail"]);
  const respond = async (url) => url.includes("/api/v1/organizations") ? Response.json(gardens) : features(url);
  const view = await renderSignedInRoute(routeModules.mail.default, "/ai/mail", gardens, (container) => container.textContent.includes(NOTICE), { respond });
  try {
    gardens = organizations("member", ["mail"]);
    gardens.organizations[0].suspendedFeatureIds = ["mail"];
    const [button] = findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === "もう一度確かめる");
    await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true })); });
    assert.ok(await waitUntil(() => view.container.textContent.includes("一時停止中")));
    assert.doesNotMatch(view.container.textContent, /確認できました/u);
  } finally {
    view.unmount();
  }
});
