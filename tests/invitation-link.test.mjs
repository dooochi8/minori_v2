import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { ACCEPT_RESPONSE_MAX_BYTES, acceptInvitation } from "../apps/client/dist/types/app/invitations/accept.js";
import { createOperationId } from "../apps/client/dist/types/app/invitations/model.js";
import {
  invitationNavigationStamp,
  readInvitationTokenFromFragment,
  shouldReadInvitationFragment,
} from "../apps/client/dist/types/app/invitations/token.js";

test("招待Tokenはfragmentだけを読み、query・制御文字・過大値を拒否する", () => {
  assert.equal(readInvitationTokenFromFragment("#token=raw-token"), "raw-token");
  assert.equal(readInvitationTokenFromFragment("#context=invite&token=raw-token"), "raw-token");
  assert.equal(readInvitationTokenFromFragment("?token=raw-token"), null);
  assert.equal(readInvitationTokenFromFragment("#token=raw%00token"), null);
  assert.equal(readInvitationTokenFromFragment(`#token=${"x".repeat(513)}`), null);
  assert.equal(readInvitationTokenFromFragment("#token="), null);
});

test("自分のfragment除去は欠落リンクとして読み直さない", () => {
  const stamp = invitationNavigationStamp("/invitation/invite-a", "", "history-key");
  assert.equal(shouldReadInvitationFragment(false, stamp, stamp, ""), false);
  assert.equal(shouldReadInvitationFragment(true, stamp, stamp, ""), true);
  assert.equal(shouldReadInvitationFragment(false, stamp, stamp, "#token=raw-token"), true);
  assert.equal(shouldReadInvitationFragment(false, null, stamp, ""), true);
  const next = invitationNavigationStamp("/invitation/invite-a", "", "next-key");
  assert.equal(shouldReadInvitationFragment(false, stamp, next, ""), true);
});

test("受諾はTokenを本文とIdempotency-Keyだけに載せ、URLへ出さない", async () => {
  const calls = [];
  const request = async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify({ id: "invitation-a", organization_id: "garden-a", replayed: true }), { status: 200 });
  };
  assert.deepEqual(await acceptInvitation(request, "invitation-a", "raw-token", "operation-accept-0001"), {
    kind: "ok",
    organizationId: "garden-a",
    replayed: true,
  });
  assert.equal(calls[0].input, "/api/v1/invitations/invitation-a/accept");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "operation-accept-0001");
  assert.equal(calls[0].init.headers["content-type"], "application/json");
  assert.equal(calls[0].init.body, JSON.stringify({ token: "raw-token" }));
  assert.equal(String(calls[0].input).includes("raw-token"), false);
  assert.equal(createOperationId().length >= 16, true);
});

test("受諾の401・409・過大応答は成功へ混ぜない", async () => {
  assert.deepEqual(
    await acceptInvitation(async () => new Response("", { status: 401 }), "invitation-a", "raw-token", "operation-accept-0001"),
    { kind: "unauthorized" },
  );
  assert.deepEqual(
    await acceptInvitation(
      async () => new Response(JSON.stringify({ code: "INVITATION_CONFLICT", state: "expired" }), { status: 409 }),
      "invitation-a",
      "raw-token",
      "operation-accept-0001",
    ),
    { kind: "conflict", state: "expired" },
  );
  assert.deepEqual(
    await acceptInvitation(
      async () => new Response(JSON.stringify({ code: "INVITATION_CONFLICT" }), { status: 409 }),
      "invitation-a",
      "raw-token",
      "operation-accept-0001",
    ),
    { kind: "conflict", state: "unknown" },
  );
  assert.deepEqual(
    await acceptInvitation(
      async () => new Response("x".repeat(ACCEPT_RESPONSE_MAX_BYTES + 1), { status: 200 }),
      "invitation-a",
      "raw-token",
      "operation-accept-0001",
    ),
    { kind: "failed", message: "操作を完了できませんでした。" },
  );
});

test("同一タブの再送リンクはメモリへ取り込み、保存や自動受諾をしない", async () => {
  const [route, signedOut, hooks, routes] = await Promise.all([
    readFile(new URL("../apps/client/app/routes/invitation.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/invitations/signed-out.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/invitations/hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  ]);
  assert.match(routes, /route\("invitation\/:invitationId"/u);
  assert.match(routes, /route\("members"/u);
  assert.doesNotMatch(route, /localStorage|sessionStorage|webStorage\(|returnTo|searchParams/u);
  assert.match(route, /history\.replaceState/u);
  assert.match(route, /hashchange/u);
  assert.match(route, /shouldReadInvitationFragment/u);
  assert.doesNotMatch(signedOut, /localStorage|sessionStorage|webStorage\(|returnTo|searchParams/u);
  assert.match(signedOut, /元の最新招待メールをもう一度開く/u);
  assert.match(signedOut, /自動復帰は行いません/u);
  assert.match(route, /key=\{JSON\.stringify\(\[invitationId, user\.id, fragment\?\.revision\]\)\}/u);
  assert.doesNotMatch(route, /(useEffect|useLayoutEffect|useKeyed\w*Subscription)\([\s\S]*\.accept\(/u);
  assert.match(route, /onClick=\{\(\) => void acceptance\.accept\(\)\}/u);
  assert.match(hooks, /attemptRef\.current \+= 1/u);
  assert.match(hooks, /operationIdRef\.current = createOperationId\(\)/u);
  assert.match(hooks, /if \(attemptRef\.current !== attempt\) return/u);
});
