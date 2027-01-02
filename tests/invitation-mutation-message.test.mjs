import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { createInvitation } from "../apps/client/dist/types/app/invitations/model.js";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { invitationMutationMessage, memberMutationMessage } = await import("../apps/client/dist/types/app/invitations/mutation-message.js");
const { MEMBER_FORBIDDEN_MESSAGE } = await import("../apps/client/dist/types/app/invitations/member-controls.js");

const EMAIL = "teacher@example.test";

test("受け入れ待ちの宛先へ再招待すると、招待中であることと再送の手順を宛先つきで示す", async () => {
  const conflict = async () => new Response(JSON.stringify({
    code: "INVITATION_CONFLICT",
    state: "already_invited",
  }), { status: 409, headers: { "content-type": "application/json" } });
  const result = await createInvitation(conflict, "garden-a", EMAIL, "member", "operation-create-again");
  assert.deepEqual(result, { kind: "conflict", state: "already_invited" });
  assert.deepEqual(invitationMutationMessage({ kind: "create", email: EMAIL }, result), {
    kind: "error",
    text: `${EMAIL} にはすでに招待中です。招待履歴の「再送」から送り直してください。役割を変えるときは、取り消してから招待し直してください。`,
  });
});

test("招待の送信・再送・取消の成功は、どの宛先への操作かを示す", () => {
  assert.deepEqual(invitationMutationMessage({ kind: "create", email: EMAIL }, { kind: "ok", replayed: false }), {
    kind: "ok",
    text: `${EMAIL} に招待を送信しました。`,
  });
  assert.deepEqual(invitationMutationMessage({ kind: "resend", email: EMAIL }, { kind: "ok", replayed: false }), {
    kind: "ok",
    text: `${EMAIL} に招待を再送しました。`,
  });
  assert.deepEqual(invitationMutationMessage({ kind: "revoke", email: EMAIL }, { kind: "ok", replayed: false }), {
    kind: "ok",
    text: `${EMAIL} への招待を取り消しました。`,
  });
  assert.deepEqual(invitationMutationMessage({ kind: "resend", email: EMAIL }, { kind: "ok", replayed: true }), {
    kind: "ok",
    text: `前回の操作結果を反映しました。${EMAIL} に招待を再送しました。`,
  });
});

test("ほかの409は従来の文言のまま、宛先の有無で変わらない", () => {
  const operation = { kind: "resend", email: EMAIL };
  assert.deepEqual(invitationMutationMessage(operation, { kind: "conflict", state: "unknown" }), {
    kind: "error",
    text: "状態が変わったため操作できません。最新情報を確認してください。",
  });
  assert.deepEqual(invitationMutationMessage(operation, { kind: "conflict", state: "revoked" }), {
    kind: "error",
    text: "状態が変わったため操作できません。最新情報を確認してください。",
  });
  assert.deepEqual(invitationMutationMessage(operation, { kind: "conflict", state: "expired" }), {
    kind: "error",
    text: "招待の期限が切れています。",
  });
  assert.deepEqual(invitationMutationMessage({ kind: "create", email: EMAIL }, { kind: "conflict", state: "already_member" }), {
    kind: "error",
    text: "このメールアドレスはすでに所属しています。",
  });
});

test("メンバー操作の文言は招待の宛先表示に巻き込まれない", () => {
  assert.deepEqual(memberMutationMessage({ kind: "ok", replayed: false }), { kind: "ok", text: "操作を反映しました。" });
  assert.deepEqual(memberMutationMessage({ kind: "forbidden" }), { kind: "error", text: MEMBER_FORBIDDEN_MESSAGE });
  assert.deepEqual(memberMutationMessage({ kind: "conflict", state: "unknown" }), {
    kind: "error",
    text: "状態が変わったため操作できません。最新情報を確認してください。",
  });
});
