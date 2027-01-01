import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { MailRunNotice } = await import("../apps/client/dist/types/app/mail-compose/generation-notice.js");
const { TextRecoveryGuide } = await import("../apps/client/dist/types/app/acceptance-recovery/guide.js");
const { textRecovery } = await import("../apps/client/dist/types/app/acceptance-recovery/table.js");
const { TextRequestRejectionNotice } = await import("../apps/client/dist/types/app/text-generation/request-rejection-notice.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const LOCKED = { locked: true, onPress: () => undefined };
const PRESSABLE = { locked: false, onPress: () => undefined };
const render = (observation, recovery = null, action = PRESSABLE) => renderToStaticMarkup(createElement(MailRunNotice, {
  observation, noticeRef: null, messageRef: null, onRetryObservation: () => undefined,
  recovery: createElement(TextRecoveryGuide, { recovery, confirm: action, release: action }),
}));

test("受付済みの結果を取れないときは、再確認のボタンだけを付けて注意の通知にする", () => {
  const html = render({ kind: "observation_failed", runId: "mail-one" });
  assert.match(html, /^<section tabindex="-1" class="compose-source compose-source--notice compose-source--error" role="alert">/u);
  assert.match(html, /<h2>受付済みの返信文面を確認できません<\/h2>/u);
  assert.match(html, /<button class="compose-secondary" type="button">実行結果を再確認<\/button>/u);
});

test("受付不明は、依頼が残っていれば確認、消えていれば解除の案内とボタンを出し、処理中は押せない", () => {
  const confirm = render({ kind: "acceptance_unknown", situation: "unasked", runId: null }, textRecovery("mail", "unasked"), LOCKED);
  assert.match(confirm, /<button class="compose-secondary" type="button" disabled="">受付状況を確認<\/button>/u);
  assert.doesNotMatch(confirm, /受付不明を解除/u);
  const release = render({ kind: "acceptance_unknown", situation: "body_lost", runId: null }, textRecovery("mail", "body_lost"));
  assert.match(release, /<button class="compose-secondary" type="button">受付不明を解除<\/button>/u);
  assert.doesNotMatch(release, /受付状況を確認<\/button>/u);
  assert.doesNotMatch(render({ kind: "acceptance_unknown", situation: "unasked", runId: "mail-one" }), /<button/u);
});

test("結果待ちは控えめな通知でボタンを出さず、通知のない状態では何も描かない", () => {
  const waiting = render({ kind: "waiting", runId: null });
  assert.match(waiting, /class="compose-source compose-source--notice" role="status" aria-live="polite"/u);
  assert.doesNotMatch(waiting, /<button/u);
  assert.equal(render({ kind: "manual" }), "");
});

test("受付されなかった依頼の通知は、見出しと本文を注意の枠に出す", () => {
  const html = renderToStaticMarkup(createElement(TextRequestRejectionNotice, { rejection: { kind: "request_rejected", reason: "conflict", retry: "explicit" }, noticeRef: null }));
  assert.equal(html, '<section tabindex="-1" class="compose-source compose-source--notice compose-source--error" role="alert"><h2>生成の依頼は受け付けられませんでした</h2><p>同じ依頼の受付状態と食い違ったため、生成していません。入力はそのまま残っています。もう一度生成してください。</p></section>');
});
