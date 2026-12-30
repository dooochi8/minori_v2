import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { APP_UPDATE_REQUIRED_CODE, APP_UPDATE_REQUIRED_MESSAGE, isAppUpdateRequired } = await import("../packages/contracts/dist/index.js");
const { restoreSession } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { SessionEntry } = await import("../apps/client/dist/types/app/app-shell.js");
const { invitationSessionEntry } = await import("../apps/client/dist/types/app/invitations/signed-out.js");
const { registerPanelFor, showsRegistrationIntro } = await import("../apps/client/dist/types/app/register-panel.js");
const { sessionRejection } = await import("../apps/client/dist/types/app/organization-http.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const updateRequiredBody = JSON.stringify({ code: APP_UPDATE_REQUIRED_CODE, message: APP_UPDATE_REQUIRED_MESSAGE });

test("Session の確認で APP_UPDATE_REQUIRED を受けたら update_required にする", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(updateRequiredBody, { status: 403 })),
    { kind: "update_required" },
  );
});

test("403 でもほかのコードは update_required にしない", async () => {
  const state = await restoreSession(async () => new Response(JSON.stringify({ code: "FORBIDDEN", message: "x" }), { status: 403 }));
  assert.equal(state.kind, "error");
});

test("APP_UPDATE_REQUIRED を 403 以外で受けても update_required にしない", async () => {
  const state = await restoreSession(async () => new Response(updateRequiredBody, { status: 503 }));
  assert.equal(state.kind, "error");
});

test("更新が要るときの画面は TestFlight での更新を案内し、ほかの操作への導線を出さない", () => {
  const html = renderToStaticMarkup(SessionEntry({ state: { kind: "update_required" }, refresh: () => undefined, markSignedOut: async () => true }));
  assert.match(html, /新しい版が/u);
  assert.ok(html.includes(`role="alert">${APP_UPDATE_REQUIRED_MESSAGE}</p>`), html);
  assert.match(html, /アプリを開き直してください/u);
  for (const forbidden of [/<a /u, /<form/u, /<button/u, /<nav/u]) {
    assert.doesNotMatch(html, forbidden, `操作できる要素 ${forbidden} が出た`);
  }
});

test("更新が要るかは 403 と APP_UPDATE_REQUIRED の組だけで決め、ログインの送信と Session の確認で同じ判定を使う", () => {
  const body = JSON.parse(updateRequiredBody);
  assert.equal(isAppUpdateRequired(403, body), true);
  for (const [status, candidate] of [
    [401, body], [503, body], [200, body],
    [403, { code: "CONSENT_REQUIRED", message: "x" }],
    [403, { code: APP_UPDATE_REQUIRED_CODE }],
    [403, null], [403, "APP_UPDATE_REQUIRED"],
  ]) {
    assert.equal(isAppUpdateRequired(status, candidate), false, `${status} ${JSON.stringify(candidate)}`);
  }
});

test("招待画面は更新が要るとき未ログイン向けの案内でなく更新の案内を出す", () => {
  for (const hasToken of [true, false]) {
    const html = renderToStaticMarkup(invitationSessionEntry({ state: { kind: "update_required" }, refresh: () => undefined, markSignedOut: async () => true }, hasToken));
    assert.doesNotMatch(html, /id="invitation-title"/u);
    assert.match(html, /TestFlight で minori を更新してください/u);
  }
});

test("登録画面は update_required を更新の案内の panel にし、登録の説明を出さない", () => {
  const panel = registerPanelFor({ kind: "update_required" });
  assert.deepEqual(panel, { kind: "update_required" });
  assert.equal(showsRegistrationIntro(panel), false);
});

test("園の通信は update_required の Session を一時的に使えない扱いにする", () => {
  assert.equal(sessionRejection({ kind: "update_required" }, "user-1"), "unavailable");
});
