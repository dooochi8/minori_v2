import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS } from "../packages/contracts/dist/index.js";
import { holdDraftStorage } from "./helpers/hold-draft-storage.mjs";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
const { SESSION_EXPIRED_MESSAGE } = await import("../apps/client/dist/types/app/app-shell-model.js");

const GARDEN = {
  id: "sign-out-garden", name: "検証つばき園", slug: "sign-out-garden", role: "owner", suspendedFeatureIds: [],
  aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false },
};
const GARDENS_PATH = "/api/v1/organizations";
const SIGN_OUT = "この端末からログアウト";
const SIGNED_OUT_MESSAGE = "ログアウトしました。";
const QUIET_ROUNDS = 20;
const LATE_ANSWER_LIMIT = 5;
const LATE_READS = ["/api/v1/consents", "/api/auth/two-factor/status", GARDENS_PATH, `${GARDENS_PATH}/${GARDEN.id}/ai-keys`, `${GARDENS_PATH}/${GARDEN.id}/retention-policy`];

const respondJson = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const unauthorized = () => respondJson(401, { code: "VERIFIED_SESSION_REQUIRED", message: "ログインが必要です。", request_id: "late-401" });
const { promise: neverAnswered } = Promise.withResolvers();
const byRole = (container, role) => findAll(container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
const buttons = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name);
const settle = () => waitUntil(() => false, { attempts: QUIET_ROUNDS });

async function press(container, name) {
  const [button] = buttons(container, name);
  assert.ok(button, `「${name}」がない: ${container.textContent.slice(0, 300)}`);
  await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true })); });
}

const consentRecords = (userId) => ["terms", "privacy"].map((kind) => ({
  id: `consent-${kind}`, purpose: "terms_privacy", actor_user_id: userId, resource_scope: kind,
  consent_version: CURRENT_CONSENT_VERSIONS[kind], recorded_at: "2026-12-16T00:00:00.000Z", withdrawn_at: null,
}));

async function openSettings(name, latePath, { session = unauthorized, onSignOut, signOutAnswer = () => respondJson(200, { status: "signed_out" }) } = {}) {
  const userId = `sign-out-${name}`;
  const late = Promise.withResolvers();
  const acknowledged = Promise.withResolvers();
  const server = { signedOut: false, answeredLate: 0, gardenReads: 0 };
  const view = await renderSignedInRoute(Settings, "/settings", { userId, organizations: [GARDEN] },
    (node) => buttons(node, SIGN_OUT).length === 1, {
      respond: async (url) => {
        const { pathname } = new URL(url, "http://localhost");
        if (pathname === GARDENS_PATH) server.gardenReads += 1;
        if (pathname === "/api/auth/sign-out") {
          server.signedOut = true;
          await onSignOut?.();
          await acknowledged.promise;
          return signOutAnswer();
        }
        if (pathname === latePath) {
          await late.promise;
          server.answeredLate += 1;
          return server.answeredLate > LATE_ANSWER_LIMIT ? neverAnswered : unauthorized();
        }
        if (server.signedOut && pathname === "/api/auth/get-session") return session();
        return undefined;
      },
      consents: async () => respondJson(200, { consents: consentRecords(userId) }),
    });
  assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  await settle();
  return { ...view, late, acknowledged, server };
}

async function signOut(view) {
  await press(view.container, SIGN_OUT);
  assert.equal(await waitUntil(() => view.server.signedOut), true, "ログアウトの要求を送っていない");
}

function assertShown(view, message) {
  assert.deepEqual(byRole(view.container, "status"), [message], view.container.textContent.slice(0, 200));
  assert.deepEqual(byRole(view.container, "alert"), []);
}

function assertLeft(view, message) {
  assert.ok(view.server.answeredLate > 0, "遅れた401を返していない");
  assertShown(view, message);
}

const ORDERS = {
  "ログアウトの応答より先に": async ({ late, acknowledged, server }) => {
    late.resolve();
    await settle();
    assert.ok(server.answeredLate > 0, "ログアウトの応答より先に401を返していない");
    acknowledged.resolve();
  },
  "ログアウトの応答と同時に": async ({ late, acknowledged }) => {
    await act(async () => { acknowledged.resolve(); late.resolve(); });
  },
};
const SESSION_ANSWERS = {
  "確かめ直しは401": unauthorized,
  "確かめ直しは503": () => respondJson(503, {}),
};

for (const latePath of LATE_READS) {
  for (const [order, deliver] of Object.entries(ORDERS)) {
    for (const [answer, session] of Object.entries(SESSION_ANSWERS)) {
      test(`${latePath} の401が${order}届く（${answer}）ときも「${SIGNED_OUT_MESSAGE}」が残る`, async () => {
        const view = await openSettings(`${latePath}-${order}-${answer}`, latePath, { session });
        await signOut(view);
        await deliver(view);
        await settle();
        assertLeft(view, SIGNED_OUT_MESSAGE);
        view.unmount();
      });
    }
  }
}

test("ログアウトしていないのに同意の読み込みが401なら、期限切れの文を出してログアウトする", async () => {
  const view = await openSettings("consents-expired", "/api/v1/consents");
  view.late.resolve();
  await settle();
  assertLeft(view, SESSION_EXPIRED_MESSAGE);
  view.unmount();
});

test("ログアウトの応答そのものが401なら、期限切れの文を出してログアウトする", async () => {
  const view = await openSettings("sign-out-expired", null, { signOutAnswer: unauthorized });
  await signOut(view);
  view.acknowledged.resolve();
  await settle();
  assertShown(view, SESSION_EXPIRED_MESSAGE);
  view.unmount();
});

const LATE_ACTIONS = {
  "同意の撤回": {
    path: "/api/v1/consents/consent-terms/withdraw",
    async submit(container) {
      await press(container, "同意を撤回");
      await press(container, "撤回してログアウト");
    },
  },
  "アカウントの削除の依頼": {
    path: "/api/v1/deletion-requests",
    async submit(container) {
      await press(container, "アカウントを削除する");
      const [understood] = findAll(container, (node) => node.tagName === "INPUT" && node.parentNode?.textContent.includes("完全に消えることを理解しました"));
      await act(async () => {
        understood.checked = true;
        understood.dispatchEvent(new MinEvent("click", { bubbles: true }));
      });
      await press(container, "削除を依頼してログアウト");
    },
  },
};

for (const [action, { path, submit }] of Object.entries(LATE_ACTIONS)) {
  test(`${action}が401なら、期限切れの文を出してログアウトする`, async () => {
    const view = await openSettings(`${action}-expired`, path);
    view.late.resolve();
    await submit(view.container);
    await settle();
    assertLeft(view, SESSION_EXPIRED_MESSAGE);
    view.unmount();
  });

  for (const [order, deliver] of Object.entries(ORDERS)) {
    test(`${action}の401が${order}届いても、期限切れでなく「${SIGNED_OUT_MESSAGE}」を出す`, async () => {
      const view = await openSettings(`${action}-${order}`, path);
      await submit(view.container);
      await signOut(view);
      await deliver(view);
      await settle();
      assertLeft(view, SIGNED_OUT_MESSAGE);
      view.unmount();
    });
  }
}

test("端末の後片付けが終わらない間に園の一覧が401でも、一覧を取り直し続けない", async (t) => {
  let release = null;
  const view = await openSettings("slow-cleanup", GARDENS_PATH, { onSignOut: async () => { release = await holdDraftStorage(t); } });
  await signOut(view);
  await ORDERS["ログアウトの応答と同時に"](view);
  await settle();
  assert.deepEqual(byRole(view.container, "status").filter((text) => text === SIGNED_OUT_MESSAGE), [], "後片付けが止まっていない");
  assert.equal(view.server.gardenReads, 1, "後片付けの間に園の一覧を取り直した");
  await release();
  await settle();
  assertLeft(view, SIGNED_OUT_MESSAGE);
  view.unmount();
});
