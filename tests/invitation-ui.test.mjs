import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { acceptInvitation } from "../apps/client/dist/types/app/invitations/accept.js";
import { acceptanceViewForConflict } from "../apps/client/dist/types/app/invitations/acceptance-view.js";
import {
  MANAGEMENT_LIST_MAX_ITEMS,
  MANAGEMENT_RESPONSE_MAX_BYTES,
  createInvitation,
  fetchManagement,
  fetchManagementMembers,
  parseManagementInvitationsResponse,
  parseManagementMembersResponse,
  resendInvitation,
  revokeInvitation,
} from "../apps/client/dist/types/app/invitations/model.js";
import { readInvitationTokenFromFragment } from "../apps/client/dist/types/app/invitations/token.js";

const identity = { userId: "user-a", organizationId: "garden-a" };
const member = {
  membershipId: "membership-a",
  userId: "user-a",
  name: "主任🌱",
  email: "owner@example.test",
  role: "owner",
  status: "active",
};
const invitation = {
  id: "invitation-a",
  email: "member@example.test",
  role: "member",
  status: "pending",
  expiresAt: "2026-10-01T00:00:00.000Z",
  deliveryStatus: "sent",
};

test("管理projectionはserver identity、bounded配列、Token秘密を再検証する", () => {
  assert.deepEqual(parseManagementMembersResponse({ ...identity, members: [member] }, identity.userId, identity.organizationId), {
    ...identity,
    members: [member],
  });
  assert.deepEqual(parseManagementInvitationsResponse({ ...identity, invitations: [invitation] }, identity.userId, identity.organizationId), {
    ...identity,
    invitations: [invitation],
  });
  assert.deepEqual(parseManagementMembersResponse({ ...identity, userId: "user-b", members: [member] }, identity.userId, identity.organizationId), {
    userId: "user-b",
    organizationId: identity.organizationId,
    members: [member],
  });
  assert.equal(parseManagementMembersResponse({ ...identity, userId: "", members: [member] }, identity.userId, identity.organizationId), null);
  assert.equal(parseManagementMembersResponse({ ...identity, members: [{ ...member, token: "raw-secret" }] }, identity.userId, identity.organizationId), null);
  assert.equal(parseManagementInvitationsResponse({ ...identity, invitations: [{ ...invitation, token_hash: "hash" }] }, identity.userId, identity.organizationId), null);
  assert.equal(parseManagementMembersResponse({ ...identity, members: Array.from({ length: MANAGEMENT_LIST_MAX_ITEMS + 1 }, (_, index) => ({ ...member, membershipId: `membership-${index}`, userId: `user-${index}` })) }, identity.userId, identity.organizationId), null);
});

test("管理readは401/503と応答byte上限をreadyへ混ぜない", async () => {
  const response = async (input) => new Response(JSON.stringify(input.includes("/members")
    ? { ...identity, members: [member] }
    : { ...identity, invitations: [invitation] }), { status: 200 });
  assert.deepEqual(await fetchManagement(response, identity.userId, identity.organizationId), {
    kind: "ready",
    ...identity,
    members: [member],
    invitations: [invitation],
  });
  assert.deepEqual(await fetchManagement(async () => new Response("", { status: 401 }), identity.userId, identity.organizationId), { kind: "unauthorized" });
  assert.deepEqual(await fetchManagement(async () => new Response("", { status: 503 }), identity.userId, identity.organizationId), { kind: "unavailable" });
  assert.deepEqual(await fetchManagement(async () => new Response("x".repeat(MANAGEMENT_RESPONSE_MAX_BYTES + 1), { status: 200 }), identity.userId, identity.organizationId), {
    kind: "failed",
    message: "園の管理情報を取得できませんでした。時間をおいて再度お試しください。",
  });
  const switchedIdentityResponse = async (input) => new Response(JSON.stringify(input.includes("/members")
    ? { userId: "user-b", organizationId: identity.organizationId, members: [member] }
    : { userId: "user-b", organizationId: identity.organizationId, invitations: [invitation] }), { status: 200 });
  assert.deepEqual(await fetchManagement(switchedIdentityResponse, identity.userId, identity.organizationId), { kind: "identity_mismatch" });
});

test("職員の一覧だけを読むときも、招待を読まず、同じ識別の照合と失敗の分類を使う", async () => {
  const paths = [];
  const membersOnly = async (input) => {
    paths.push(input);
    return new Response(JSON.stringify({ ...identity, members: [member] }), { status: 200 });
  };
  assert.deepEqual(await fetchManagementMembers({ request: membersOnly, ...identity }), { kind: "ready", members: [member] });
  assert.deepEqual(paths, ["/api/v1/organizations/garden-a/management/members"]);
  assert.deepEqual(await fetchManagementMembers({ request: async () => new Response("", { status: 401 }), ...identity }), { kind: "unauthorized" });
  assert.deepEqual(await fetchManagementMembers({ request: async () => new Response("", { status: 403 }), ...identity }), { kind: "forbidden" });
  assert.deepEqual(await fetchManagementMembers({ request: async () => new Response("", { status: 503 }), ...identity }), { kind: "unavailable" });
  assert.deepEqual(await fetchManagementMembers({ request: async () => new Response("{}", { status: 200 }), ...identity }), { kind: "failed" });
  const otherUser = async () => new Response(JSON.stringify({ userId: "user-b", organizationId: identity.organizationId, members: [member] }), { status: 200 });
  assert.deepEqual(await fetchManagementMembers({ request: otherUser, ...identity }), { kind: "identity_mismatch" });
  assert.deepEqual(await fetchManagementMembers({ request: membersOnly, userId: "", organizationId: identity.organizationId }), { kind: "identity_mismatch" });
});

test("管理readは、片方の解析失敗を別人の応答より先に失敗として扱う", async () => {
  const mixed = async (input) => new Response(input.includes("/members")
    ? JSON.stringify({ userId: "user-b", organizationId: identity.organizationId, members: [member] })
    : "{}", { status: 200 });
  assert.deepEqual(await fetchManagement(mixed, identity.userId, identity.organizationId), {
    kind: "failed",
    message: "園の管理情報を取得できませんでした。時間をおいて再度お試しください。",
  });
});

test("再送と取消はbodyなしで送り、400は失敗メッセージ、202と200は成功になる", async () => {
  const calls = [];
  const ok = async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify({ status: input.endsWith("/resend") ? "pending" : "revoked" }), {
      status: input.endsWith("/resend") ? 202 : 200,
      headers: { "content-type": "application/json" },
    });
  };
  assert.deepEqual(await resendInvitation(ok, "invitation-a", "operation-resend-0001"), { kind: "ok" });
  assert.deepEqual(await revokeInvitation(ok, "invitation-a", "operation-revoke-0001"), { kind: "ok" });
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[1].init.method, "DELETE");
  assert.equal("body" in calls[0].init, false);
  assert.equal("body" in calls[1].init, false);
  assert.equal(calls[0].init.headers["Idempotency-Key"], "operation-resend-0001");
  assert.equal(calls[1].init.headers["Idempotency-Key"], "operation-revoke-0001");

  const failed = async () => new Response(JSON.stringify({ code: "INVALID_REQUEST" }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
  assert.deepEqual(await revokeInvitation(failed, "invitation-a", "operation-revoke-0002"), {
    kind: "failed",
    message: "操作を完了できませんでした。",
  });
  assert.deepEqual(await revokeInvitation(ok, "invitation-a", "operation-revoke-0003"), { kind: "ok" });
});

test("招待mutationは既存HTTP契約と配送未設定状態を保持する", async () => {
  const calls = [];
  const noContent = async (input, init) => {
    calls.push({ input, init });
    return new Response(null, { status: 204 });
  };
  assert.deepEqual(await revokeInvitation(noContent, "invitation-a", "operation-revoke"), { kind: "ok" });
  assert.equal(calls[0].init.method, "DELETE");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "operation-revoke");

  const deliveryUnavailable = async () => new Response(JSON.stringify({ code: "INVITATION_UNAVAILABLE" }), { status: 503 });
  assert.deepEqual(await createInvitation(deliveryUnavailable, "garden-a", "member@example.test", "member", "operation-create"), { kind: "delivery_unavailable" });
  assert.deepEqual(await acceptInvitation(deliveryUnavailable, "invitation-a", "raw-token", "operation-accept"), { kind: "unavailable" });
});

test("所属を確認できた再受け入れだけが、すでに参加している案内を出す", async () => {
  const alreadyMember = async () => new Response(JSON.stringify({
    code: "INVITATION_CONFLICT",
    state: "already_member",
  }), { status: 409, headers: { "content-type": "application/json" } });
  const memberResult = await acceptInvitation(alreadyMember, "invitation-a", "raw-token", "operation-accept-member");
  assert.equal(memberResult.kind, "conflict");
  assert.deepEqual(acceptanceViewForConflict(memberResult.state), {
    kind: "already_member",
    message: "この園にはすでに参加しています。",
  });

  const accepted = async () => new Response(JSON.stringify({
    code: "INVITATION_CONFLICT",
    state: "accepted",
  }), { status: 409, headers: { "content-type": "application/json" } });
  const unconfirmed = await acceptInvitation(accepted, "invitation-a", "raw-token", "operation-accept-unconfirmed");
  assert.equal(unconfirmed.kind, "conflict");
  assert.equal(unconfirmed.state, "accepted");
  assert.deepEqual(acceptanceViewForConflict("accepted"), {
    kind: "failed",
    message: "招待の状態を確認できませんでした。",
  });
});

test("招待Tokenはfragmentだけを読み、query・制御文字・過大値を拒否する", () => {
  assert.equal(readInvitationTokenFromFragment("#token=raw-token"), "raw-token");
  assert.equal(readInvitationTokenFromFragment("#context=invite&token=raw-token"), "raw-token");
  assert.equal(readInvitationTokenFromFragment("?token=raw-token"), null);
  assert.equal(readInvitationTokenFromFragment("#token=raw%00token"), null);
  assert.equal(readInvitationTokenFromFragment(`#token=${"x".repeat(513)}`), null);
});

test("管理UIは遅い旧mutationとToken漏えいを境界で隔離する", async () => {
  const [hooks, invitationRoute, signedOutInvitation, membersRoute, styles] = await Promise.all([
    readFile(new URL("../apps/client/app/invitations/hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/routes/invitation.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/invitations/signed-out.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/routes/members.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/invitations/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(hooks, /operationEpochRef/u);
  assert.match(hooks, /pendingTokensRef/u);
  assert.match(hooks, /epoch === operationEpochRef\.current/u);
  assert.match(hooks, /guardRef\.current \+= 1/u);
  assert.match(hooks, /result\.kind === "unauthorized" \|\| result\.kind === "identity_mismatch"/u);
  assert.doesNotMatch(invitationRoute, /localStorage|sessionStorage|webStorage\(|returnTo/u);
  assert.match(invitationRoute, /history\.replaceState/u);
  assert.doesNotMatch(signedOutInvitation, /localStorage|sessionStorage|webStorage\(|returnTo/u);
  assert.match(signedOutInvitation, /元の最新招待メールをもう一度開く/u);
  assert.match(signedOutInvitation, /自動復帰は行いません/u);
  assert.match(membersRoute, /submissionRef/u);
  assert.match(membersRoute, /emailValueRef/u);
  assert.match(membersRoute, /disabled=\{busy\}/u);
  assert.match(membersRoute, /submissionRef\.current\?\.id/u);
  assert.match(membersRoute, /toLocaleDateString\("ja-JP", \{ timeZone: "Asia\/Tokyo" \}\)/u);
  assert.equal(new Date("2026-09-30T15:00:00.000Z").toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" }), "2026/10/1");
  assert.match(styles, /:focus-visible/u);
  assert.match(styles, /prefers-reduced-motion/u);
  assert.match(styles, /max-width: 38rem/u);
});
test("管理操作の対象名とメールアドレスを省略せず表示する", async () => {
  const css = await readFile(new URL("../apps/client/app/invitations/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.management-card \.management-row__identity\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/su);
  assert.match(css, /\.management-row__identity span\s*\{[^}]*overflow-wrap:\s*anywhere[^}]*white-space:\s*normal/su);
});
