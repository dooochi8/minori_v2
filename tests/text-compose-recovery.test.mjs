import assert from "node:assert/strict";
import test from "node:test";

import { MinEvent } from "./helpers/min-dom.mjs";
import { GARDEN, json } from "./helpers/text-app-server.mjs";

const { APPS, EHON, GEKI, YOUROKU, act, brokenStorage, button, byId, confirmInputs, contracts, editor, editorSaved, findAll, messages, open, press, sendAgain, sent, shareChoices, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { TEXT_CLIENT_ERROR_CODES } = await import("../apps/client/dist/types/app/organization-http.js");
const { classifyTextSubmissionFailure, textRunAccessDenied } = await import("../apps/client/dist/types/app/text-generation/hooks.js");
const { textUnconfirmedMessage } = await import("../apps/client/dist/types/app/text-generation/copy.js");

const disabled = (element) => element.getAttribute("disabled") !== null;
const says = (container, text) => container.textContent.includes(text);
const discardButton = (container) => button(container, "破棄して移動") ?? button(container, "破棄して園を切り替える");
const copyStatuses = (container) => findAll(container, (node) => node.getAttribute("class") === "compose-copy-status").map((node) => node.textContent);
const gardenSelect = (container) => findAll(container, (node) => node.tagName === "SELECT" && node.parentNode.textContent.startsWith("利用する園を選択"))[0];
const goTo = ({ router }, url) => act(async () => { await router.navigate(url); });
const FAILED_RUN = { status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, result: null, artifact_ids: [] };

function held() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

async function revealAndAssertBlank(container, app) {
  if (app.manual !== undefined) assert.equal(byId(container, app.manual.id).value, "", `${app.manual.id} は空になる`);
  for (const [id, value] of Object.entries(app.inputs)) {
    const field = byId(container, id);
    assert.equal(field.value, "", `${id} は空になる`);
    if (field.tagName === "SELECT") await type(field, value);
  }
}

async function screen(app, options, run) {
  const view = await open(app, options);
  try { await run(view); } finally { view.unmount(); }
}

const isRunPost = ({ method, path }) => method === "POST" && /ai-runs$|regenerations$/u.test(path);
const KEEPS_WRITING = "この画面に書いた内容は保持しています。未保存の内容は、再読み込みするかログインが切れると失われます。";
const UNCONFIRMED = {
  "受付状態の食い違い（409）": {
    answer: (request) => isRunPost(request) ? json({ code: "IDEMPOTENCY_CONFLICT", message: "同じキーで別の入力は受付できません。" }, 409) : undefined,
    next: "「受付不明を解除」を押すと、もう一度生成できます。",
  },
  "内容の誤り（400）": {
    answer: (request) => isRunPost(request) ? json({ code: "INVALID_REQUEST", message: "入力内容を確認してください。" }, 400) : undefined,
    next: "「受付不明を解除」を押し、入力を見直してから、もう一度生成してください。",
  },
  "通信の失敗": {
    answer: ({ method, path }) => { if (method === "GET" && path === "/organizations") throw new TypeError("network"); },
    next: "接続を確認して、もう一度「受付状況を確認」を押してください。",
  },
  "サーバーの失敗（503）": {
    answer: (request) => isRunPost(request) ? json({ code: "AI_UNAVAILABLE", message: "AI受付を現在利用できません。" }, 503) : undefined,
    next: "待てないときは「受付不明を解除」を押すと、もう一度生成できます。",
  },
  "送信の切断": {
    answer: (request) => { if (isRunPost(request)) throw new TypeError("network"); },
    next: "待てないときは「受付不明を解除」を押すと、もう一度生成できます。",
  },
  "規約の再同意待ち（403）": {
    answer: (request) => isRunPost(request) ? json({ code: contracts.CONSENT_REQUIRED_CODE, message: "利用規約への同意が必要です。" }, 403) : undefined,
    next: "ブラウザの別の画面で minori を開いて同意してから、もう一度「受付状況を確認」を押してください。",
  },
};
const inheritedText = (server, app) => JSON.parse(sent(server, /\/drafts$/u)[0].body.initial_text)[app.manual.name];

async function failWithManualText(view, app) {
  const { container, server } = view;
  server.runOverrides = FAILED_RUN;
  await type(byId(container, app.manual.id), "手で書いた内容");
  await confirmInputs(view, app);
  await submitForm(container);
  assert.equal(await waitUntil(() => says(container, "編集内容はこの画面で保持しています。次の生成に引き継ぎます。")), true, container.textContent.slice(0, 900));
}

async function loseAcceptance({ container, server }, send = () => submitForm(container)) {
  server.acceptRun = () => { throw new TypeError("network"); };
  await send();
  assert.equal(await waitUntil(() => button(container, "受付状況を確認") !== undefined), true, container.textContent.slice(0, 900));
  assert.equal(says(container, KEEPS_WRITING), true, "確かめる前から、残っていることと失われる条件を伝える");
  assert.equal(button(container, "受付不明を解除") === undefined, true, "一度も確かめないうちは、重複しうる解除を出さない");
}

async function generated(view, app) {
  await confirmInputs(view, app);
  await submitForm(view.container);
  assert.equal(await waitUntil(() => editorSaved(view.container)), true, view.container.textContent.slice(0, 600));
}

for (const [name, app] of Object.entries(APPS)) {
  const withScreen = (title, options, run) => test(`${name}：${title}`, () => screen(app, options, run));

  for (const [status, code] of [[403, "FORBIDDEN"], [404, "NOT_FOUND"]]) {
    withScreen(`実行結果を見る権限がない（${status}）と分かったら、入力と編集を消して案内だけを残す`, {}, async (view) => {
      const { container, server } = view;
      server.intercept = ({ method, path }) => method === "GET" && path.startsWith("/ai-runs/") ? json({ code, message: "表示できません。" }, status) : undefined;
      await type(byId(container, app.manual.id), "手で書いた内容");
      await confirmInputs(view, app);
      await submitForm(container);
      const message = "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。";
      assert.equal(await waitUntil(() => messages(container, "alert").includes(message)), true, container.textContent.slice(0, 600));
      assert.equal(findAll(container, (node) => node.tagName === "FORM").length, 0);
      await goTo(view, `/ai/${app.featureId}`);
      assert.equal(await waitUntil(() => button(container, "確認へ進む") !== undefined), true);
      await revealAndAssertBlank(container, app);
    });
  }

  withScreen("手で書いただけでも園を切り替える前に確かめ、破棄すると前の園の内容を残さない", { gardens: [GARDEN, "garden-2"] }, async (view) => {
    const { container } = view;
    await type(byId(container, app.manual.id), "前の園の内容");
    await type(gardenSelect(container), "garden-2");
    await press(button(container, "編集を続ける"));
    assert.equal(byId(container, app.manual.id).value, "前の園の内容");
    await type(gardenSelect(container), "garden-2");
    await press(discardButton(container));
    assert.equal(await waitUntil(() => byId(container, app.manual.id)?.value === ""), true);
    await revealAndAssertBlank(container, app);
  });

  withScreen("入力の途中で別の実行結果を開くと離脱を確かめ、破棄した入力は戻っても出さない", {}, async (view) => {
    const { container, router } = view;
    for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
    await type(byId(container, app.manual.id), "手で書いた内容");
    await press(button(container, "確認へ進む"));
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    assert.equal(router.state.location.search, "", "確かめるまで移動しない");
    await press(discardButton(container));
    assert.equal(await waitUntil(() => editor(container) !== undefined), true, container.textContent.slice(0, 600));
    assert.equal(byId(container, `${app.featureId}-privacy-title`) === undefined, true, "確認の段も初めに戻す");
    await goTo(view, `/ai/${app.featureId}`);
    assert.equal(await waitUntil(() => byId(container, app.manual.id) !== undefined), true);
    await revealAndAssertBlank(container, app);
  });

  withScreen("コピーの完了前に書き直したら、前の内容の「コピーしました」を出さない", {}, async ({ container }) => {
    const writing = held();
    Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: () => writing.promise }, configurable: true });
    try {
      await type(byId(container, app.manual.id), "前の内容");
      await press(button(container, `${app.manual.label}をコピー`));
      await type(byId(container, app.manual.id), "書き直した内容");
      await act(async () => { writing.release(); });
      assert.deepEqual(copyStatuses(container), []);
    } finally {
      delete globalThis.navigator.clipboard;
    }
  });

  withScreen("端末に送信の準備を保存できないときは送信せず、編集を残して理由を出す", {}, async (view) => {
    const { container, server } = view;
    await type(byId(container, app.manual.id), "残す編集");
    await confirmInputs(view, app);
    const restore = brokenStorage("setItem");
    try { await submitForm(container); } finally { restore(); }
    assert.ok(messages(container, "alert").some((message) => message.startsWith("送信の準備を保存できませんでした。")), container.textContent.slice(0, 600));
    assert.deepEqual(sent(server, /ai-runs/u), []);
    assert.equal(byId(container, app.manual.id).value, "残す編集");
    await sendAgain(view, app);
    assert.equal(await waitUntil(() => editorSaved(container)), true, "直れば同じ画面から生成できる");
  });

  withScreen("破棄して離れたら、送信の失敗の案内も残さない", {}, async (view) => {
    const { container } = view;
    await confirmInputs(view, app);
    const restore = brokenStorage("setItem");
    try { await submitForm(container); } finally { restore(); }
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    await press(discardButton(container));
    assert.equal(await waitUntil(() => editor(container) !== undefined), true);
    assert.equal(says(container, "送信の準備を保存できませんでした。"), false);
  });

  withScreen("下書きの保存が終わるまで、再生成も離脱もできない", {}, async (view) => {
    const { container, server } = view;
    await generated(view, app);
    assert.equal(says(container, "編集内容を引き継いで下書きを開きます。"), false);
    const saving = held();
    server.intercept = ({ method, path }) => method === "PUT" && path.startsWith("/drafts/") ? saving.promise : undefined;
    const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === app.manual.label)[0].getAttribute("for");
    await type(byId(container, id), "保存中の内容");
    assert.equal(await waitUntil(() => sent(server, /^\/drafts\//u).length === 1), true);
    assert.equal(disabled(button(container, app.regenerate)), true);
    await submitForm(container);
    assert.deepEqual(sent(server, /regenerations$/u), []);
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    assert.equal(disabled(discardButton(container)), true);
    await press(discardButton(container));
    assert.match(view.router.state.location.search, /runId=run-1/u);
    await act(async () => { saving.release(undefined); });
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    assert.equal(disabled(discardButton(container)), false);
  });

  withScreen("共有が終わるまで、書きかけがなくても離脱できない", {}, async (view) => {
    const { container, server, router } = view;
    await generated(view, app);
    const sharing = held();
    server.intercept = ({ path }) => path.endsWith("/shares") ? sharing.promise : undefined;
    await press(button(container, shareChoices(app)[0].label));
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    assert.match(router.state.location.search, /runId=run-1/u);
    assert.equal(disabled(discardButton(container)), true);
    await act(async () => { sharing.release(undefined); });
    assert.equal(await waitUntil(() => says(container, "共有しました。")), true);
  });

  withScreen("材料も編集も下書きに残っていれば、確かめずに別の実行結果へ移る", {}, async (view) => {
    await generated(view, app);
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    assert.match(view.router.state.location.search, /runId=run-9/u);
  });

  withScreen("材料も編集も下書きに残っていれば、確かめずに別の園へ移り、入力は持ち込まない", { gardens: [GARDEN, "garden-2"] }, async (view) => {
    const { container } = view;
    await generated(view, app);
    await type(gardenSelect(container), "garden-2");
    assert.equal(await waitUntil(() => byId(container, app.manual.id) !== undefined), true, container.textContent.slice(0, 600));
    await revealAndAssertBlank(container, app);
  });

  withScreen("手で書いた内容の引き継ぎは、下書きに保存できたら終える", {}, async (view) => {
    const { container, server } = view;
    await type(byId(container, app.manual.id), "手で書いた内容");
    await generated(view, app);
    assert.equal(await waitUntil(() => !says(container, "編集内容を引き継いで下書きを開きます。")), true);
    assert.equal(says(container, "編集内容はこの画面で保持しています。"), false);
    assert.equal(sent(server, /\/drafts$/u).length, 1);
  });

  withScreen("生成に失敗したら、手で書いた内容を保持し、次の生成の下書きへ引き継ぐ", {}, async (view) => {
    const { container, server } = view;
    server.runOverrides = FAILED_RUN;
    await type(byId(container, app.manual.id), "手で書いた内容");
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => says(container, "編集内容はこの画面で保持しています。次の生成に引き継ぎます。")), true, container.textContent.slice(0, 600));
    const conditionalFirst = Object.keys(app.inputs).reverse();
    for (const id of conditionalFirst) await type(byId(container, id), "");
    await goTo(view, `/ai/${app.featureId}`);
    await press(button(container, "編集を続ける"));
    server.runOverrides = {};
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));
    assert.equal(sent(server, /regenerations$/u).length, 1);
    assert.equal(JSON.parse(sent(server, /\/drafts$/u)[0].body.initial_text)[app.manual.name], "手で書いた内容");
  });

  for (const [ending, { answer, next }] of Object.entries(UNCONFIRMED)) {
    withScreen(`生成に失敗したあと、受付の確かめ直しが${ending}に終わっても、書いた内容を保持し、解除すれば次の生成へ引き継ぐ`, {}, async (view) => {
      const { container, server } = view;
      await failWithManualText(view, app);
      await loseAcceptance(view, () => sendAgain(view, app));
      server.intercept = answer;
      await press(button(container, "受付状況を確認"));
      assert.equal(await waitUntil(() => says(container, next)), true, container.textContent.slice(0, 900));
      assert.equal(says(container, KEEPS_WRITING), true, container.textContent.slice(0, 900));
      assert.equal(document.activeElement.textContent.endsWith(next), true, "確かめた結果へフォーカスを移す");
      assert.equal(disabled(button(container, "生成状況を確認中…")), true, "受付が分からない間は、もう一度生成させない");
      server.intercept = null;
      server.acceptRun = null;
      server.runOverrides = {};
      await press(button(container, "受付不明を解除"));
      assert.equal(says(container, "次の生成で重複して実行されることがあります。"), true);
      await press(button(container, "解除する"));
      assert.equal(says(container, "編集内容はこの画面で保持しています。次の生成に引き継ぎます。"), true, container.textContent.slice(0, 900));
      assert.equal(document.activeElement.id, `${app.featureId}-generate-title`, "解除したら、次に使う生成の欄へフォーカスを移す");
      await sendAgain(view, app);
      assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 900));
      assert.equal(inheritedText(server, app), "手で書いた内容");
      const keys = sent(server, /regenerations$/u).map(({ key }) => key);
      assert.equal(new Set(keys).size, 2, "解除したあとの生成だけが新しい依頼になる");
      assert.notEqual(keys.at(-1), keys[0]);
    });
  }

  withScreen("確かめ直しの返事を待つ間に別の欄へ移っていれば、フォーカスを奪わない", { gardens: [GARDEN, "garden-2"] }, async (view) => {
    const { container, server } = view;
    await failWithManualText(view, app);
    await loseAcceptance(view, () => sendAgain(view, app));
    const confirming = held();
    const { answer, next } = UNCONFIRMED["サーバーの失敗（503）"];
    server.intercept = async (request) => { await confirming.promise; return answer(request); };
    await press(button(container, "受付状況を確認"));
    gardenSelect(container).focus();
    assert.equal(says(container, next), false, "まだ返事は届いていないはず");
    confirming.release();
    assert.equal(await waitUntil(() => says(container, next)), true, container.textContent.slice(0, 900));
    assert.equal(document.activeElement === gardenSelect(container), true, "園の選択欄に居続ける");
  });

  withScreen("確かめ直しが断られても、同じ依頼としてもう一度確かめられ、受け付けられていれば書いた内容を引き継ぐ", {}, async (view) => {
    const { container, server } = view;
    await failWithManualText(view, app);
    await loseAcceptance(view, () => sendAgain(view, app));
    server.intercept = UNCONFIRMED["通信の失敗"].answer;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => says(container, "接続を確認して、もう一度「受付状況を確認」を押してください。")), true, container.textContent.slice(0, 900));
    server.intercept = null;
    server.acceptRun = null;
    server.runOverrides = {};
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 900));
    assert.equal(inheritedText(server, app), "手で書いた内容");
    const [first, ...again] = sent(server, /regenerations$/u);
    assert.deepEqual(again.map(({ key, body }) => ({ key, body })), [{ key: first.key, body: first.body }]);
  });

  withScreen("最初の生成の確かめ直しが断られても、入力と書いた内容を残し、解除すればそのまま生成できる", {}, async (view) => {
    const { container, server } = view;
    await type(byId(container, app.manual.id), "手で書いた内容");
    await confirmInputs(view, app);
    await loseAcceptance(view);
    server.intercept = UNCONFIRMED["受付状態の食い違い（409）"].answer;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => button(container, "受付不明を解除") !== undefined), true, container.textContent.slice(0, 900));
    await press(button(container, "受付不明を解除"));
    await press(button(container, "解除せず戻る"));
    assert.ok(button(container, "受付状況を確認"), "解除しなければ、確かめ直しも残る");
    await press(button(container, "受付不明を解除"));
    server.intercept = null;
    server.acceptRun = null;
    await press(button(container, "解除する"));
    assert.equal(byId(container, app.manual.id).value, "手で書いた内容");
    for (const [id, value] of Object.entries(app.inputs)) assert.equal(byId(container, id).value, value);
    await sendAgain(view, app);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 900));
    assert.equal(inheritedText(server, app), "手で書いた内容");
  });

  withScreen("確かめ直しが断られたあと、受付情報を端末から消せないときは、解除せずに理由を出し、書いた内容も残す", {}, async (view) => {
    const { container, server } = view;
    await failWithManualText(view, app);
    await loseAcceptance(view, () => sendAgain(view, app));
    server.intercept = UNCONFIRMED["内容の誤り（400）"].answer;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => button(container, "受付不明を解除") !== undefined), true, container.textContent.slice(0, 900));
    await press(button(container, "受付不明を解除"));
    const restore = brokenStorage("removeItem");
    try { await press(button(container, "解除する")); } finally { restore(); }
    assert.ok(messages(container, "alert").includes("受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。"));
    await press(button(container, "解除する"));
    assert.equal(says(container, "編集内容はこの画面で保持しています。次の生成に引き継ぎます。"), true);
  });

  withScreen("できた下書きの再生成で確かめ直しが断られても、解除すれば読み直さずに元の結果と下書きへ戻る", {}, async (view) => {
    const { container, server } = view;
    await generated(view, app);
    const [draft] = server.drafts.values();
    await loseAcceptance(view, () => sendAgain(view, app));
    server.intercept = UNCONFIRMED["受付状態の食い違い（409）"].answer;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => button(container, "受付不明を解除") !== undefined), true, container.textContent.slice(0, 900));
    server.intercept = ({ method, path }) => method === "GET" && /^\/ai-runs\/[^/]+$/u.test(path) ? json({}, 503) : undefined;
    await press(button(container, "受付不明を解除"));
    await press(button(container, "解除する"));
    assert.equal(await waitUntil(() => editor(container) !== undefined && says(container, "AIが生成した原文")), true, container.textContent.slice(0, 900));
    assert.equal(server.drafts.size, 1);
    assert.equal([...server.drafts.values()][0].text, draft.text);
  });

  withScreen("確かめ直しで元の結果が見つからないと分かったら、入力と編集を消して案内だけを残す", {}, async (view) => {
    const { container, server } = view;
    await failWithManualText(view, app);
    await loseAcceptance(view, () => sendAgain(view, app));
    server.intercept = (request) => isRunPost(request) ? json({ code: "NOT_FOUND", message: "見つかりません。" }, 404) : undefined;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => says(container, "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。")), true, container.textContent.slice(0, 900));
    assert.equal(button(container, "受付不明を解除"), undefined);
  });

  withScreen("手で書かずに生成に失敗したら、保持している編集があるとは言わない", {}, async (view) => {
    const { container, server } = view;
    server.runOverrides = FAILED_RUN;
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => says(container, "失敗しました。")), true, container.textContent.slice(0, 600));
    assert.equal(says(container, "編集内容はこの画面で保持しています。"), false);
    assert.equal(says(container, "編集内容を引き継いで下書きを開きます。"), false);
  });

  withScreen("受付の確認を続けて押しても、送り直しは1回だけ", {}, async (view) => {
    const { container, server } = view;
    server.acceptRun = () => { throw new TypeError("network"); };
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => button(container, "受付状況を確認") !== undefined), true);
    const answering = held();
    server.acceptRun = () => answering.promise;
    await press(button(container, "受付状況を確認"), 2);
    assert.equal(sent(server, /\/ai-runs$/u).length, 2);
  });

  withScreen("送信中に離れたら、遅れて届いた受付で画面を動かさない", {}, async (view) => {
    const { container, server, router } = view;
    const answering = held();
    server.acceptRun = () => answering.promise;
    await type(byId(container, app.manual.id), "手で書いた内容");
    await confirmInputs(view, app);
    await submitForm(container);
    await submitForm(container);
    assert.equal(sent(server, /\/ai-runs$/u).length, 1, "送信中の二度目は送らない");
    for (const id of [...Object.keys(app.inputs), app.manual.id]) assert.equal(disabled(byId(container, id)), true, `送信中は ${id} を変えられない`);
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    await press(discardButton(container));
    const opened = () => router.state.location.search;
    assert.match(opened(), /runId=run-9/u);
    await act(async () => { answering.release(json({ run_id: "run-1", parent_run_id: null }, 202)); });
    assert.match(opened(), /runId=run-9/u);
  });

  withScreen("止まっている理由と送り直せるかを、生成ボタンの近くに出す", {}, async (view) => {
    const { container, server } = view;
    server.acceptRun = () => json({ code: contracts.AI_FEATURE_SUSPENDED_CODE, message: contracts.AI_FEATURE_SUSPENDED_MESSAGE }, 403);
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => messages(container, "alert").includes(`${contracts.AI_FEATURE_SUSPENDED_MESSAGE}入力と編集内容は保持しています。再開されてから、生成ボタンで再試行してください。`)), true, container.textContent.slice(0, 600));
    server.acceptRun = () => json({ code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" }, 429);
    const restore = brokenStorage("removeItem");
    try {
      await sendAgain(view, app);
      assert.equal(await waitUntil(() => messages(container, "alert").some((message) => message.includes("送信情報を消去できないため、再送を止めています。"))), true, container.textContent.slice(0, 600));
      assert.equal(disabled(button(container, "生成状況を確認中…")), true);
    } finally { restore(); }
  });
}

for (const app of [APPS["製作レシピ"], GEKI, EHON]) {
  test(`${app.featureId}：実行状況を取れないときは再確認でき、精算の確認中でも下書きを開く`, () => screen(app, {}, async (view) => {
    const { container, server } = view;
    server.intercept = ({ method, path }) => method === "GET" && path.startsWith("/ai-runs/") ? json({}, 503) : undefined;
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => button(container, "実行状況を再確認") !== undefined), true, container.textContent.slice(0, 600));
    server.intercept = null;
    server.runOverrides = { settlement_status: "reconciliation_pending" };
    await press(button(container, "実行状況を再確認"));
    assert.equal(await waitUntil(() => editor(container) !== undefined), true, container.textContent.slice(0, 600));
    assert.ok(says(container, "生成結果は取得済みです。利用分の精算は確認中です。"));
  }));

  test(`${app.featureId}：受付不明の情報を端末から消せないときは、解除せずに理由を出す`, () => screen(app, { pendingKey: "前の依頼", ready: (container) => button(container, "受付不明を解除") !== undefined }, async ({ container }) => {
    await press(button(container, "受付不明を解除"));
    const restore = brokenStorage("removeItem");
    try { await press(button(container, "解除する")); } finally { restore(); }
    assert.ok(messages(container, "alert").includes("受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。"));
    assert.ok(button(container, "受付不明を解除"));
    await press(button(container, "解除する"));
    assert.equal(button(container, "受付不明を解除") === undefined, true);
    assert.equal(document.activeElement.id, `${app.featureId}-generate-title`, "生成ボタンがまだ押せなくても、フォーカスを失わない");
  }));
}

const STRUCTURED = { geki: GEKI, ehon: EHON };

test("下書きが欄の並びでない App は、受付不明の確かめ直しをここですべて確かめる", () => {
  const { TEXT_FEATURE_IDS, TEXT_FIELD_FEATURE_IDS } = contracts;
  assert.deepEqual(Object.keys(STRUCTURED), TEXT_FEATURE_IDS.filter((id) => !TEXT_FIELD_FEATURE_IDS.includes(id)));
});

for (const app of Object.values(STRUCTURED)) {
  test(`${app.featureId}：受付が分からないときは、同じ依頼として確かめ直す`, () => screen(app, {}, async (view) => {
    const { container, server } = view;
    await confirmInputs(view, app);
    await loseAcceptance(view);
    server.acceptRun = null;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => editor(container) !== undefined), true, container.textContent.slice(0, 600));
    const [first, again] = sent(server, /\/ai-runs$/u);
    assert.equal(first.key, again.key);
  }));

  for (const [ending, { answer, next }] of Object.entries(UNCONFIRMED)) {
    test(`${app.featureId}：受付の確かめ直しが${ending}に終わっても、入力を残し、解除すればもう一度生成できる`, () => screen(app, {}, async (view) => {
      const { container, server } = view;
      await confirmInputs(view, app);
      await loseAcceptance(view);
      server.intercept = answer;
      await press(button(container, "受付状況を確認"));
      assert.equal(await waitUntil(() => says(container, next)), true, container.textContent.slice(0, 900));
      assert.equal(document.activeElement.textContent.endsWith(next), true, "確かめた結果へフォーカスを移す");
      server.intercept = null;
      server.acceptRun = null;
      await press(button(container, "受付不明を解除"));
      await press(button(container, "解除する"));
      assert.equal(document.activeElement.id, `${app.featureId}-generate-title`);
      for (const [id, value] of Object.entries(app.inputs)) assert.equal(byId(container, id).value, value);
      await submitForm(container);
      assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 900));
    }));
  }

  test(`${app.featureId}：1つでも書いていれば、離れる前に確かめる`, () => screen(app, {}, async (view) => {
    const [[id, value]] = Object.entries(app.inputs);
    await type(byId(view.container, id), value);
    await goTo(view, `/ai/${app.featureId}?runId=run-9&organizationId=${GARDEN}`);
    assert.equal(view.router.state.location.search, "", "確かめるまで移動しない");
    await press(button(view.container, "編集を続ける"));
    assert.equal(byId(view.container, id).value, value);
  }));
}

test("geki：配役の合計が、入力した人数と違えば知らせる", () => screen(GEKI, {}, async (view) => {
  const total = GEKI.generated.cast.reduce((sum, { count }) => sum + count, 0);
  await confirmInputs(view, { ...GEKI, inputs: { ...GEKI.inputs, "geki-children-count": String(total + 1) } });
  await submitForm(view.container);
  assert.equal(await waitUntil(() => editorSaved(view.container)), true, view.container.textContent.slice(0, 600));
  assert.equal(says(view.container, `配役の人数の合計（${total}人）が、子どもの人数（${total + 1}人）と合っていません。`), true, view.container.textContent.slice(0, 1500));
}));

test("youroku：受付が分からないとき、画面が変わる前に2回押しても、同じ依頼として1回だけ確かめ直す", () => screen(YOUROKU, {}, async ({ container, server }) => {
  const recheck = () => button(container, "同じ内容で受付を確認");
  server.acceptRun = () => { throw new TypeError("network"); };
  await type(byId(container, "youroku-grade"), "年長");
  await type(byId(container, "youroku-episode"), "積み木で長い道を作った。");
  await press(button(container, "確認へ進む"));
  await press(button(container, "確認して続ける"));
  await press(button(container, "指導要録を生成"));
  assert.equal(await waitUntil(() => recheck() !== undefined), true, container.textContent.slice(0, 600));
  const confirming = held();
  server.acceptRun = () => confirming.promise;
  await press(recheck(), 2);
  assert.equal(recheck() === undefined, true, "確かめている間は押せないはず");
  confirming.release(null);
  assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));
  const requests = sent(server, /\/ai-runs$/u);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].key, requests[1].key);
}));

test("youroku：送信した本文が残っていない受付情報は、重複の可能性を認めてから解除でき、端末から消せなければ理由を出す", () => screen(YOUROKU, { pendingKey: "前の依頼", ready: (container) => button(container, "受付情報を解除") !== undefined }, async ({ container }) => {
  const release = () => button(container, "受付情報を解除");
  const failure = "端末の受付情報を解除できません。端末の保存状態を確認してください。";
  assert.equal(disabled(release()), true);
  const acknowledge = findAll(container, (node) => node.tagName === "INPUT" && node.parentNode.textContent === "重複実行の可能性を理解しました")[0];
  await act(async () => {
    acknowledge.checked = true;
    acknowledge.dispatchEvent(new MinEvent("click", { bubbles: true }));
  });
  assert.equal(disabled(release()), false);
  const restore = brokenStorage("removeItem");
  try { await press(release()); } finally { restore(); }
  assert.ok(messages(container, "alert").includes(failure));
  await press(release());
  assert.equal(release() === undefined, true, "解除したら消えるはず");
  assert.equal(messages(container, "alert").includes(failure), false);
}));

test("youroku：ログインが切れたら編集を閉じる", () => screen(YOUROKU, { search: `?runId=run-1&organizationId=${GARDEN}`, ready: (container) => editor(container) !== undefined }, async ({ container, server }) => {
  server.intercept = ({ path }) => path.startsWith("/drafts/") ? json({ code: "UNAUTHORIZED", message: "ログインしてください。" }, 401) : undefined;
  assert.equal(await waitUntil(() => editorSaved(container)), true);
  await press(button(container, "版を保存"));
  assert.equal(await waitUntil(() => editor(container) === undefined), true);
}));

test("youroku：引き継ぐ編集が長すぎたら送信せず、上限まで短くすると生成する", () => screen(YOUROKU, {}, async ({ container, server }) => {
  const cautions = byId(container, "youroku-cautions");
  await type(cautions, "🌱".repeat(contracts.YOUROKU_TEXT_MAX_LENGTH + 1));
  await type(byId(container, "youroku-grade"), "年中");
  await type(byId(container, "youroku-episode"), "積み木で長い道を作った。");
  await press(button(container, "確認へ進む"));
  await press(button(container, "確認して続ける"));
  await press(button(container, "指導要録を生成"));
  assert.ok(messages(container, "alert").includes("注意点は4096文字までです。引き継ぐ内容を短くしてください。"), messages(container, "alert").join());
  assert.deepEqual(sent(server, /ai-runs/u), []);
  await type(cautions, "🌱".repeat(contracts.YOUROKU_TEXT_MAX_LENGTH));
  await press(button(container, "指導要録を生成"));
  assert.equal(sent(server, /ai-runs$/u).length, 1);
}));

test("受付の確かめ直しは、どの種類の失敗で終わっても、権限の失敗で閉じるか、次に押すボタンを伝える", () => {
  for (const reason of TEXT_CLIENT_ERROR_CODES) for (const target of ["new_run", "regeneration"]) for (const mutationMayHaveCommitted of [false, true]) {
    const ending = classifyTextSubmissionFailure({ reason, mutationMayHaveCommitted, target, delivery: "confirmation", handling: "keep_input_and_unknown" });
    const label = `${reason}・${target}・受付済みの可能性${mutationMayHaveCommitted ? "あり" : "なし"}`;
    if (ending.kind === "error") assert.equal(textRunAccessDenied(ending.reason), true, `${label}: 権限の失敗でないのに、次の操作がないまま閉じる`);
    else assert.match(textUnconfirmedMessage(ending.unconfirmed), /「受付状況を確認」|「受付不明を解除」/u, label);
  }
});
