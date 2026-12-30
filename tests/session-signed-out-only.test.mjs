import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { invitationSessionEntry } = await import("../apps/client/dist/types/app/invitations/signed-out.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const SIGNED_OUT_INVITATION = /id="invitation-title"/u;
const render = (state, hasToken) => renderToStaticMarkup(invitationSessionEntry({ state, refresh: () => undefined, markSignedOut: async () => true }, hasToken));

const unauthenticatedStates = [
  { kind: "restoring" },
  { kind: "error", message: "ログイン状態を確認できませんでした。" },
  { kind: "cleanup_failed", message: "端末の下書きを確認できませんでした。" },
  { kind: "consent_required" },
];

test("Session の確認が終わっていない・失敗した・同意待ちのとき、招待画面は未ログイン向けの案内を出さない", () => {
  for (const state of unauthenticatedStates) {
    for (const hasToken of [true, false]) {
      const html = render(state, hasToken);
      assert.doesNotMatch(html, SIGNED_OUT_INVITATION, `${state.kind} で未ログイン向けの案内が出た`);
      assert.doesNotMatch(html, /招待リンクを確認できません。最新の招待メール/u, `${state.kind} で未ログイン向けの案内が出た`);
    }
  }
});

test("Session の確認失敗・後片付け失敗では、再確認できる SessionEntry の表示を出す", () => {
  for (const state of unauthenticatedStates.filter((candidate) => "message" in candidate)) {
    const html = render(state, true);
    assert.match(html, /id="session-title"/u);
    assert.match(html, new RegExp(state.message, "u"));
    assert.match(html, /もう一度確認する/u);
  }
});

test("未ログインのときだけ、招待画面はログイン・登録の案内を出す", () => {
  const withToken = render({ kind: "signed_out" }, true);
  assert.match(withToken, SIGNED_OUT_INVITATION);
  assert.match(withToken, /ログイン後に招待を受け入れます/u);
  assert.match(withToken, /href="\/login"/u);
  assert.doesNotMatch(withToken, /role="status"/u);
  assert.match(render({ kind: "signed_out" }, false), /招待リンクを確認できません。最新の招待メール/u);
});

test("未ログインのお知らせ（ログアウトしました等）は招待画面にも出す", () => {
  const html = render({ kind: "signed_out", message: "ログアウトしました。" }, true);
  assert.match(html, SIGNED_OUT_INVITATION);
  assert.match(html, /role="status">ログアウトしました。</u);
});
