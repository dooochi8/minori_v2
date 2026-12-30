import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { IDBDatabase } from "fake-indexeddb";

import { ACCOUNT_DELETION_PENDING_CODE, CONSENT_REQUIRED_CODE, CURRENT_CONSENT_VERSIONS } from "../packages/contracts/dist/index.js";
import { leaveDraftOnDevice } from "./helpers/device-draft.mjs";
import { holdDraftStorage } from "./helpers/hold-draft-storage.mjs";
import { MinEvent, buttonsNamed, findAll, installMinDom, textsByRole } from "./helpers/min-dom.mjs";
import { json } from "./helpers/text-app-server.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act, renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const { SIGN_OUT, SIGNED_OUT_MESSAGE, rejected, settle, signedOut, unauthorized } = await import("./helpers/sign-out-screen.mjs");
const { default: Home } = await import("../apps/client/dist/types/app/routes/home.js");
const { default: Invitation } = await import("../apps/client/dist/types/app/routes/invitation.js");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
const { SESSION_EXPIRED_MESSAGE } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { createOfflineDraftLifecycle, getSharedOfflineDraftLifecycle, OFFLINE_CLEANUP_ERROR_MESSAGE } = await import("../apps/client/dist/types/app/offline-lifecycle.js");

const SIGN_OUT_FAILED_MESSAGE = "ログアウトできませんでした。接続を確認して再度お試しください。";
const CONSENT_RECORD = {
  id: "consent-terms", purpose: "terms_privacy", actor_user_id: "gate-user", resource_scope: "terms",
  consent_version: CURRENT_CONSENT_VERSIONS.terms, recorded_at: "2026-12-16T00:00:00.000Z", withdrawn_at: null,
};
const PENDING_REQUEST = {
  id: "job-1", scope: "account", status: "pending",
  requested_at: "2026-12-16T00:00:00.000Z", cancel_deadline: "2027-01-15T00:00:00.000Z",
};

const unavailable = () => json({}, 503);
const button = (container, name) => buttonsNamed(container, name)[0];
const activeUserId = async () => (await getSharedOfflineDraftLifecycle().captureTicket()).ticket.userId;
const dispatch = (node, type) => act(async () => { node.dispatchEvent(new MinEvent(type, { bubbles: true })); });

const GATES = {
  "規約の再同意待ち": {
    code: CONSENT_REQUIRED_CODE,
    ready: "同意して続ける",
    lateRequest: { method: "POST", path: "/api/v1/consents" },
    accepted: () => json(CONSENT_RECORD, 201),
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
    accepted: () => json({ id: PENDING_REQUEST.id, status: "cancelled", expires_at: null }),
    submit: (container) => dispatch(button(container, "削除を取り消す"), "click"),
  },
};

async function openGate(gate, { Screen = Settings, path = "/settings", signOutAnswer = signedOut, lateAnswer = unauthorized, sessionAfter = signedOut, onSignOut, onPassed } = {}) {
  const late = Promise.withResolvers();
  const server = { signedOut: false, passed: false, answeredLate: 0 };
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
        if (pathname === "/api/auth/get-session") {
          if (server.signedOut) return sessionAfter();
          if (!server.passed) return rejected(403, gate.code);
          await onPassed?.();
          return undefined;
        }
        if (method === gate.lateRequest.method && pathname === gate.lateRequest.path) {
          await late.promise;
          server.answeredLate += 1;
          const answer = lateAnswer();
          server.passed = answer.ok;
          return answer;
        }
        if (pathname === "/api/v1/deletion-requests") return json({ items: [PENDING_REQUEST] });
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
  assert.deepEqual({ status: textsByRole(view.container, "status"), alert: textsByRole(view.container, "alert") }, { status, alert }, view.container.textContent.slice(0, 200));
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
      assert.deepEqual(textsByRole(view.container, "status"), [SIGNED_OUT_MESSAGE], view.container.textContent.slice(0, 200));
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

  test(`${waiting}の画面で、ログアウトの応答を待つ間に別のタブで別の人がログインしたら、その人の下書きと印は残る`, async (t) => {
    const nextUserId = `next-user-${gate.code}`;
    let onDevice = null;
    const view = await openGate(gate, {
      onSignOut: async () => {
        assert.equal((await createOfflineDraftLifecycle().activate(nextUserId)).ok, true);
        onDevice = await leaveDraftOnDevice(t, nextUserId);
      },
    });
    await signOut(view);
    assertShown(view, { status: [SIGNED_OUT_MESSAGE] });
    assert.deepEqual(await onDevice(), { drafts: 1, activeUserId: nextUserId });
    view.unmount();
    assert.equal((await getSharedOfflineDraftLifecycle().clearForLogout(nextUserId)).ok, true);
  });

  test(`${waiting}の画面で、ログアウトの応答を待つ間に先に押した操作が通っても、利用者の印を残さない`, async (t) => {
    const acknowledged = Promise.withResolvers();
    let release = null;
    const view = await openGate(gate, {
      lateAnswer: gate.accepted,
      onSignOut: () => acknowledged.promise,
      onPassed: async () => { release = await holdDraftStorage(t); },
    });
    assert.equal(await activeUserId(), null);
    await gate.submit(view.container);
    await signOut(view);
    view.late.resolve();
    await settle();
    assert.ok(release, "操作が通ったあとに確かめ直していない");
    acknowledged.resolve();
    await settle();
    await release();
    await settle();
    assertShown(view, { status: [SIGNED_OUT_MESSAGE] });
    assert.equal(await activeUserId(), null);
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
    assert.deepEqual(textsByRole(view.container, "alert"), [], "後片付けの間に確かめ直した");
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
