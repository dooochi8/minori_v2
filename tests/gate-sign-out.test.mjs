import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { IDBDatabase } from "fake-indexeddb";

import { ACCOUNT_DELETION_PENDING_CODE, CONSENT_REQUIRED_CODE } from "../packages/contracts/dist/index.js";
import { leaveDraftOnDevice } from "./helpers/device-draft.mjs";
import { holdDraftStorage } from "./helpers/hold-draft-storage.mjs";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { default: Home } = await import("../apps/client/dist/types/app/routes/home.js");
const { default: Invitation } = await import("../apps/client/dist/types/app/routes/invitation.js");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
const { SESSION_EXPIRED_MESSAGE } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { getSharedOfflineDraftLifecycle, OFFLINE_CLEANUP_ERROR_MESSAGE } = await import("../apps/client/dist/types/app/offline-lifecycle.js");

const SIGN_OUT = "この端末からログアウト";
const SIGNED_OUT_MESSAGE = "ログアウトしました。";
const SIGN_OUT_FAILED_MESSAGE = "ログアウトできませんでした。接続を確認して再度お試しください。";
const QUIET_ROUNDS = 20;
const PENDING_REQUEST = {
  id: "job-1", scope: "account", status: "pending",
  requested_at: "2026-12-16T00:00:00.000Z", cancel_deadline: "2027-01-15T00:00:00.000Z",
};

const respondJson = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const rejected = (status, code) => respondJson(status, { code, message: "この操作はできません。", request_id: "gate" });
const unauthorized = () => rejected(401, "VERIFIED_SESSION_REQUIRED");
const unavailable = () => respondJson(503, {});
const signedOut = () => respondJson(200, { status: "signed_out" });
const settle = () => waitUntil(() => false, { attempts: QUIET_ROUNDS });
const byRole = (container, role) => findAll(container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
const button = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name)[0];
const dispatch = (node, type) => act(async () => { node.dispatchEvent(new MinEvent(type, { bubbles: true })); });

const GATES = {
  "規約の再同意待ち": {
    code: CONSENT_REQUIRED_CODE,
    ready: "同意して続ける",
    lateRequest: { method: "POST", path: "/api/v1/consents" },
    async submit(container) {
      const [checkbox] = findAll(container, (node) => node.tagName === "INPUT");
      checkbox.checked = true;
      await dispatch(checkbox, "click");
      const [form] = findAll(container, (node) => node.tagName === "FORM");
      await dispatch(form, "submit");
    },
  },
  "アカウントの削除待ち": {
    code: ACCOUNT_DELETION_PENDING_CODE,
    ready: "削除を取り消す",
    lateRequest: { method: "POST", path: `/api/v1/deletion-requests/${PENDING_REQUEST.id}/cancel` },
    submit: (container) => dispatch(button(container, "削除を取り消す"), "click"),
  },
};

async function openGate(gate, { Screen = Settings, path = "/settings", signOutAnswer = signedOut, sessionAfter = signedOut, onSignOut } = {}) {
  const late = Promise.withResolvers();
  const server = { signedOut: false, answeredLate: 0 };
  const view = await renderSignedInRoute(Screen, path, { userId: "gate-user", organizations: [] },
    (container) => button(container, gate.ready) !== undefined && button(container, SIGN_OUT) !== undefined, {
      respond: async (url, init) => {
        const { pathname } = new URL(url, "http://localhost");
        const method = init?.method ?? "GET";
        if (pathname === "/api/auth/sign-out") {
          await onSignOut?.();
          const answer = signOutAnswer();
          server.signedOut = answer.ok || answer.status === 401;
          return answer;
        }
        if (pathname === "/api/auth/get-session") return server.signedOut ? sessionAfter() : rejected(403, gate.code);
        if (method === gate.lateRequest.method && pathname === gate.lateRequest.path) {
          await late.promise;
          server.answeredLate += 1;
          return unauthorized();
        }
        if (pathname === "/api/v1/deletion-requests") return respondJson(200, { items: [PENDING_REQUEST] });
        return undefined;
      },
    });
  assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  return { ...view, late, server };
}

async function signOut(view) {
  await dispatch(button(view.container, SIGN_OUT), "click");
  await settle();
}

function assertShown(view, { status = [], alert = [] }) {
  assert.deepEqual({ status: byRole(view.container, "status"), alert: byRole(view.container, "alert") }, { status, alert }, view.container.textContent.slice(0, 200));
}

const SCREENS = {
  "ホーム": { Screen: Home, path: "/" },
  "設定": { Screen: Settings, path: "/settings" },
  "招待": { Screen: Invitation, path: "/invitation/verify-only" },
};

for (const [waiting, gate] of Object.entries(GATES)) {
  for (const [screen, route] of Object.entries(SCREENS)) {
    test(`${screen}に出た${waiting}の画面からログアウトすると「${SIGNED_OUT_MESSAGE}」を出す`, async () => {
      const view = await openGate(gate, route);
      await signOut(view);
      assert.deepEqual(byRole(view.container, "status"), [SIGNED_OUT_MESSAGE], view.container.textContent.slice(0, 200));
      view.unmount();
    });
  }

  test(`${waiting}の画面からログアウトすると、端末の下書きと利用者の印も消える`, async (t) => {
    const userId = `draft-owner-${gate.code}`;
    assert.equal((await getSharedOfflineDraftLifecycle().activate(userId)).ok, true);
    const onDevice = await leaveDraftOnDevice(t, userId);
    const view = await openGate(gate);
    assert.deepEqual(await onDevice(), { drafts: 1, activeUserId: userId });
    await signOut(view);
    assertShown(view, { status: [SIGNED_OUT_MESSAGE] });
    assert.deepEqual(await onDevice(), { drafts: 0, activeUserId: null });
    view.unmount();
  });

  test(`${waiting}の画面で、ログアウトの応答が401なら期限切れの文を出す`, async () => {
    const view = await openGate(gate, { signOutAnswer: unauthorized });
    await signOut(view);
    assertShown(view, { status: [SESSION_EXPIRED_MESSAGE] });
    view.unmount();
  });

  test(`${waiting}の画面で、ログアウトに失敗したら画面を変えずにやり直せる`, async () => {
    const answers = [unavailable, signedOut];
    const view = await openGate(gate, { signOutAnswer: () => answers.shift()() });
    await signOut(view);
    assertShown(view, { alert: [SIGN_OUT_FAILED_MESSAGE] });
    assert.ok(button(view.container, gate.ready), "待ちの画面が消えた");
    await signOut(view);
    assertShown(view, { status: [SIGNED_OUT_MESSAGE] });
    view.unmount();
  });

  test(`${waiting}の画面で、後片付けの間に先に押した操作の401が届いても「${SIGNED_OUT_MESSAGE}」を出す`, async (t) => {
    let release = null;
    const view = await openGate(gate, { sessionAfter: unavailable, onSignOut: async () => { release = await holdDraftStorage(t); } });
    await gate.submit(view.container);
    await signOut(view);
    assertShown(view, {});
    view.late.resolve();
    await settle();
    assert.deepEqual(byRole(view.container, "alert"), [], "後片付けの間に確かめ直した");
    await release();
    await settle();
    assert.equal(view.server.answeredLate, 1, "遅れた401を返していない");
    assertShown(view, { status: [SIGNED_OUT_MESSAGE] });
    view.unmount();
  });

  test(`${waiting}の画面で、端末の後片付けに失敗したら、確かめ直したあとに「${SIGNED_OUT_MESSAGE}」を出す`, async (t) => {
    const view = await openGate(gate);
    let broken = null;
    const { fetch } = globalThis;
    t.mock.method(globalThis, "fetch", async (...request) => {
      const answer = await fetch(...request);
      if (view.server.signedOut && broken === null) {
        broken = t.mock.method(IDBDatabase.prototype, "transaction", () => { throw new Error("storage is broken"); });
      }
      return answer;
    });
    await signOut(view);
    assertShown(view, { alert: [OFFLINE_CLEANUP_ERROR_MESSAGE] });
    broken.mock.restore();
    await dispatch(button(view.container, "もう一度確認する"), "click");
    await settle();
    assertShown(view, { status: [SIGNED_OUT_MESSAGE] });
    view.unmount();
  });
}
