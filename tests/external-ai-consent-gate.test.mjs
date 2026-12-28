import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom, findAll, MinEvent } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act } = await import("../apps/client/node_modules/react/index.js");
const { AI_RESULT_DISCLAIMER } = await import("../packages/contracts/dist/index.js");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { externalAiConsentRecord, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");

const USER = "user-1";
const ORGANIZATIONS = { userId: USER, organizations: [{ id: "garden-1", name: "ひまわり園", slug: "garden-1", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };
const CONSENT_HEADING = "外部のAI事業者へ送る許可";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function hasConsentPanel(container) {
  return findAll(container, (node) => node.tagName === "H2" && node.textContent === CONSENT_HEADING).length === 1;
}

function hasThemeField(container) {
  return findAll(container, (node) => node.tagName === "INPUT" || node.tagName === "TEXTAREA").length > 0;
}

function button(container, label) {
  return findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label)[0] ?? null;
}

test("許可がないと作成画面は説明と許可ボタンだけを出し、許可すると入力欄を出す", async () => {
  const posts = [];
  const view = await renderSignedInRoute(Nurie, "/ai/nurie", ORGANIZATIONS, hasConsentPanel, {
    consents: async (_url, init) => {
      if (init?.method !== "POST") return json({ consents: [] });
      posts.push(JSON.parse(init.body));
      return json(externalAiConsentRecord(USER), 201);
    },
  });
  try {
    assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
    assert.equal(hasThemeField(view.container), false);
    assert.match(view.container.textContent, /外部のAI事業者（Google・Anthropic）へ送ります/);
    assert.ok(view.container.textContent.includes(AI_RESULT_DISCLAIMER));

    await act(async () => { button(view.container, "許可してAIを使う").dispatchEvent(new MinEvent("click", { bubbles: true })); });
    assert.equal(await waitUntil(() => hasThemeField(view.container)), true);
    assert.equal(hasConsentPanel(view.container), false);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].purpose, "external_ai");
    assert.ok(findAll(view.container, (node) => node.getAttribute("role") === "status" && node.textContent === "外部のAI事業者へ送る許可を記録しました。").length === 1);
  } finally {
    view.unmount();
  }
});

test("許可がなくても保存済みの結果を開いたときは、許可の説明と一緒に結果の画面を出す", async () => {
  const view = await renderSignedInRoute(
    Nurie,
    "/ai/nurie?runId=run-1&organizationId=garden-1",
    ORGANIZATIONS,
    (container) => hasConsentPanel(container) && hasThemeField(container),
    { consents: async () => json({ consents: [] }) },
  );
  try {
    assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  } finally {
    view.unmount();
  }
});

test("許可の記録を読めないときは、作成画面を出さずにもう一度確認するボタンを出す", async () => {
  let answer = () => json({ code: "UNAVAILABLE" }, 503);
  const view = await renderSignedInRoute(Nurie, "/ai/nurie", ORGANIZATIONS, (container) => button(container, "もう一度確認する") !== null, {
    consents: async () => answer(),
  });
  try {
    assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
    assert.equal(hasThemeField(view.container), false);
    answer = () => json({ consents: [externalAiConsentRecord(USER)] });
    await act(async () => { button(view.container, "もう一度確認する").dispatchEvent(new MinEvent("click", { bubbles: true })); });
    assert.equal(await waitUntil(() => hasThemeField(view.container)), true);
  } finally {
    view.unmount();
  }
});
