import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useManagement } = await import("../apps/client/dist/types/app/invitations/hooks.js");

const identity = { userId: "user-a", organizationId: "garden-a" };
const member = { membershipId: "membership-a", userId: "user-a", name: "主任", email: "owner@example.test", role: "owner", status: "active" };
const invitation = { id: "invitation-a", email: "member@example.test", role: "member", status: "pending", expiresAt: "2026-12-01T00:00:00.000Z", deliveryStatus: "sent" };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function managementServer() {
  let listCalls = 0;
  const request = async (input) => {
    const path = String(input);
    if (path.endsWith("/management/members")) {
      listCalls += 1;
      return json({ ...identity, members: [member] });
    }
    if (path.endsWith("/invitations") && path.includes("/organizations/")) return json({ ...identity, invitations: [invitation] });
    if (path.endsWith("/resend")) return json({ status: "pending" }, 202);
    throw new Error(`想定しない要求: ${path}`);
  };
  return { request, listCalls: () => listCalls };
}

async function mountManagement(request) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const seen = [];
  let management = null;
  function Probe({ report }) {
    report(useManagement({ identityKey: "identity-a", userId: identity.userId, organizationId: identity.organizationId, request }));
    return null;
  }
  const report = (next) => {
    management = next;
    seen.push(next.state.kind);
  };
  await act(async () => { root.render(createElement(Probe, { report })); });
  return {
    seen,
    current: () => management,
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

test("成功した操作のあとの読み込み直しでは、一覧を読み込み中に戻さず、新しい一覧に差し替える", async () => {
  const server = managementServer();
  const view = await mountManagement(server.request);
  assert.equal(view.current().state.kind, "ready");
  const before = view.seen.length;
  let result = null;
  await act(async () => { result = await view.current().resend("invitation-a"); });
  assert.deepEqual(result, { kind: "ok", replayed: false });
  assert.equal(server.listCalls(), 2, "成功のあとに一覧を読み込み直す");
  assert.deepEqual(view.seen.slice(before).filter((kind) => kind !== "ready"), [], "読み込み直しの間も一覧を消さない");
  assert.equal(view.current().state.kind, "ready");
  await view.unmount();
});

test("最初の読み込みと園の切替では、これまでどおり読み込み中を出す", async () => {
  const server = managementServer();
  const view = await mountManagement(server.request);
  assert.deepEqual(view.seen.slice(0, 2), ["unconnected", "loading"]);
  await view.unmount();
});

test("サーバーがRole変更を拒否したら、一覧を読み込み直して最新の権限で表示する", async () => {
  let listCalls = 0;
  let roleCalls = 0;
  const request = async (input) => {
    const path = String(input);
    if (path.endsWith("/management/members")) {
      listCalls += 1;
      return json({ ...identity, members: [listCalls === 1 ? member : { ...member, role: "admin" }] });
    }
    if (path.endsWith("/invitations")) return json({ ...identity, invitations: [invitation] });
    if (path.endsWith("/role")) {
      roleCalls += 1;
      return json({ code: "MEMBERSHIP_FORBIDDEN" }, 403);
    }
    throw new Error(`想定しない要求: ${path}`);
  };
  const view = await mountManagement(request);
  let result = null;
  await act(async () => { result = await view.current().changeRole("membership-a", "admin"); });
  assert.deepEqual(result, { kind: "forbidden" });
  assert.equal(roleCalls, 1);
  assert.equal(listCalls, 2, "拒否のあとに一覧を読み込み直す");
  assert.equal(view.current().state.kind, "ready");
  assert.equal(view.current().state.members[0].role, "admin", "読み込み直した最新のRoleで表示する");
  await view.unmount();
});

test("招待の操作が拒否されたときも一覧を読み込み直し、権限を失っていれば管理画面を閉じる", async () => {
  let listCalls = 0;
  const request = async (input) => {
    const path = String(input);
    if (path.endsWith("/management/members")) {
      listCalls += 1;
      return listCalls === 1 ? json({ ...identity, members: [member] }) : json({ code: "MEMBERSHIP_FORBIDDEN" }, 403);
    }
    if (path.endsWith("/invitations") && path.includes("/organizations/")) return json({ ...identity, invitations: [invitation] });
    if (path.endsWith("/resend")) return json({ code: "INVITATION_FORBIDDEN" }, 403);
    throw new Error(`想定しない要求: ${path}`);
  };
  const view = await mountManagement(request);
  let result = null;
  await act(async () => { result = await view.current().resend("invitation-a"); });
  assert.deepEqual(result, { kind: "forbidden" });
  assert.equal(listCalls, 2);
  assert.equal(view.current().state.kind, "forbidden");
  await view.unmount();
});

test("招待中の宛先への再招待で409になったら一覧を読み込み直し、別の管理者が作った招待も招待履歴に出す", async () => {
  let listCalls = 0;
  const invitedElsewhere = { ...invitation, id: "invitation-b", email: "teacher@example.test" };
  const request = async (input, init) => {
    const path = String(input);
    if (path.endsWith("/management/members")) {
      listCalls += 1;
      return json({ ...identity, members: [member] });
    }
    if (path.endsWith("/invitations") && init?.method === "POST") return json({ code: "INVITATION_CONFLICT", state: "already_invited" }, 409);
    if (path.endsWith("/invitations") && path.includes("/organizations/")) {
      return json({ ...identity, invitations: listCalls <= 1 ? [invitation] : [invitation, invitedElsewhere] });
    }
    throw new Error(`想定しない要求: ${path}`);
  };
  const view = await mountManagement(request);
  let result = null;
  await act(async () => { result = await view.current().create("teacher@example.test", "member"); });
  assert.deepEqual(result, { kind: "conflict", state: "already_invited" });
  assert.equal(listCalls, 2, "409 のあとに一覧を読み込み直す");
  assert.deepEqual(view.current().state.invitations.map((item) => item.email), ["member@example.test", "teacher@example.test"]);
  await view.unmount();
});

test("招待中以外の409では一覧を読み込み直さず、行に出した案内を消さない", async () => {
  let listCalls = 0;
  const request = async (input) => {
    const path = String(input);
    if (path.endsWith("/management/members")) {
      listCalls += 1;
      return json({ ...identity, members: [member] });
    }
    if (path.endsWith("/invitations") && path.includes("/organizations/")) return json({ ...identity, invitations: [invitation] });
    if (path.endsWith("/role")) return json({ code: "MEMBERSHIP_CONFLICT", state: "unknown" }, 409);
    throw new Error(`想定しない要求: ${path}`);
  };
  const view = await mountManagement(request);
  let result = null;
  await act(async () => { result = await view.current().changeRole("membership-a", "admin"); });
  assert.deepEqual(result, { kind: "conflict", state: "unknown" });
  assert.equal(listCalls, 1);
  await view.unmount();
});
