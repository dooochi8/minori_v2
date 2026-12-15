import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { MailRunNotice, MailRequestRejection } = await import("../apps/client/dist/types/app/mail-compose/generation-notice.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const render = (observation, unknownRecovery = null, recoveryPending = false) => renderToStaticMarkup(createElement(MailRunNotice, {
  observation, unknownRecovery, recoveryPending, noticeRef: null,
  onRetryObservation: () => undefined, onConfirmUnknown: () => undefined, onDiscardUnknown: () => undefined,
}));

test("受付済みの結果を取れないときは、再確認のボタンだけを付けて注意の通知にする", () => {
  const html = render({ kind: "observation_failed", runId: "mail-one" });
  assert.match(html, /^<section tabindex="-1" class="mail-compose-source mail-compose-source--notice mail-compose-source--error" role="alert">/u);
  assert.match(html, /<h2>受付済みの返信文面を確認できません<\/h2>/u);
  assert.match(html, /<button class="mail-compose-secondary" type="button">実行結果を再確認<\/button>/u);
});

test("受付不明は、依頼が残っていれば確認、消えていれば解除の案内とボタンを出し、処理中は押せない", () => {
  const confirm = render({ kind: "acceptance_unknown", runId: null }, "confirm", true);
  assert.match(confirm, /<p>下のボタンで、同じ内容の依頼が受け付けられたかを確かめます。新しくは生成しません。<\/p><button class="mail-compose-secondary" type="button" disabled="">同じ内容で受付を確認<\/button>/u);
  const discard = render({ kind: "acceptance_unknown", runId: null }, "discard");
  assert.match(discard, /前の依頼と重なることがあります。<\/p><button class="mail-compose-secondary" type="button">重複の可能性を確認して受付不明を解除<\/button>/u);
  assert.doesNotMatch(render({ kind: "acceptance_unknown", runId: "mail-one" }), /<button/u);
});

test("結果待ちは控えめな通知でボタンを出さず、通知のない状態では何も描かない", () => {
  const waiting = render({ kind: "waiting", runId: null });
  assert.match(waiting, /class="mail-compose-source mail-compose-source--notice" role="status" aria-live="polite"/u);
  assert.doesNotMatch(waiting, /<button/u);
  assert.equal(render({ kind: "manual" }), "");
});

test("受付されなかった依頼の通知は、表の見出しと本文を注意の枠に出す", () => {
  const html = renderToStaticMarkup(createElement(MailRequestRejection, { notice: { title: "見出し", message: "本文" }, noticeRef: null }));
  assert.equal(html, '<section tabindex="-1" class="mail-compose-source mail-compose-source--notice mail-compose-source--error" role="alert"><h2>見出し</h2><p>本文</p></section>');
});
