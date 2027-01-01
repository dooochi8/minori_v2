import assert from "node:assert/strict";
import test from "node:test";

import { json } from "./helpers/text-app-server.mjs";

const { APPS, YOUROKU, button, byId, confirmInputs, editor, editorSaved, findAll, messages, open, press, sendAgain, sent, shareChoices, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");

async function copyOutcomes(container, { id, label }) {
  const copied = async (clipboard) => {
    Object.defineProperty(globalThis.navigator, "clipboard", { value: clipboard, configurable: true });
    await press(button(container, `${label}をコピー`));
    return findAll(container, (node) => node.getAttribute("class") === "compose-copy-status").map((node) => node.textContent);
  };
  try {
    const written = [];
    assert.deepEqual(await copied({ writeText: async (text) => { written.push(text); } }), [`${label}にコピーする内容がありません。`]);
    await type(byId(container, id), "写す内容");
    assert.deepEqual(await copied(undefined), ["このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。"]);
    assert.deepEqual(await copied({ writeText: async () => { throw new Error("denied"); } }), ["コピーできませんでした。ブラウザの権限を確認してください。"]);
    assert.deepEqual(written, []);
    assert.deepEqual(await copied({ writeText: async (text) => { written.push(text); } }), [`${label}をコピーしました。`]);
    assert.deepEqual(written, ["写す内容"]);
    await type(byId(container, id), "書き直し");
    assert.equal(findAll(container, (node) => node.getAttribute("class") === "compose-copy-status").length, 0, "書き直したら前のコピーの案内を消す");
  } finally {
    delete globalThis.navigator.clipboard;
  }
}

for (const [name, app] of Object.entries(APPS)) {
  const withScreen = (title, run, options) => test(`${name}：${title}`, async () => {
    const view = await open(app, options);
    try { await run(view); } finally { view.unmount(); }
  });

  withScreen("入力、確認、生成、編集、版の保存、共有まで進み、生成前の編集を下書きへ引き継ぐ", async (view) => {
    const { container, server } = view;
    const labels = findAll(container, (node) => node.tagName === "LABEL").map((node) => findAll(node, (child) => child.tagName === "SPAN")[0]?.textContent);
    for (const marker of app.markers) assert.ok(labels.includes(marker), `${marker}: ${labels.join(" / ")}`);
    await type(byId(container, app.manual.id), "手で書いた内容");
    assert.equal(button(container, app.generate).getAttribute("disabled") !== null, true, "確認の前は生成できない");
    await confirmInputs(view, app);
    assert.equal(button(container, app.generate).getAttribute("disabled"), null);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));

    const [run] = sent(server, /\/ai-runs$/u);
    assert.deepEqual(run.body, { feature_id: app.featureId, input: app.input, file_ids: [] });
    const [created] = sent(server, /\/drafts$/u);
    const initial = JSON.parse(created.body.initial_text);
    assert.equal(initial[app.manual.name], "手で書いた内容");
    assert.deepEqual(initial, { ...app.generated, [app.manual.name]: "手で書いた内容" }, "書いていない項目は AI の本文にする");
    assert.equal(byId(container, app.manual.id) === undefined, true, "生成後は保存される下書きだけを編集する");
    const original = findAll(container, (node) => node.tagName === "PRE").map((node) => node.textContent);
    assert.deepEqual(original.slice(0, Object.keys(app.generated).length).sort(), Object.values(app.generated).sort(), "AI の原文は編集と分けて残す");

    const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === app.manual.label)[0].getAttribute("for");
    await type(byId(container, id), "直した内容");
    await waitUntil(() => sent(server, /^\/drafts\//u).length === 1 && editorSaved(container));
    const [saved] = sent(server, /^\/drafts\//u);
    assert.equal(JSON.parse(saved.body.text)[app.manual.name], "直した内容");
    await press(button(container, "版を保存"));
    assert.equal(await waitUntil(() => container.textContent.includes("保存版 1")), true);
    const [share] = shareChoices(app);
    assert.deepEqual(findAll(editor(container), (node) => node.tagName === "BUTTON" && node.textContent.trim().endsWith("に共有")).map((node) => node.textContent.trim()), shareChoices(app).map(({ label }) => label), "共有できる相手のボタンだけを出す");
    await press(button(container, share.label));
    assert.equal(await waitUntil(() => container.textContent.includes("共有しました。")), true);
    assert.equal(sent(server, /\/shares$/u)[0].body.visibility, share.visibility);

    const kept = view.storedValues.join("\n");
    assert.match(kept, new RegExp(run.key, "u"), "依頼の印だけを端末に置く");
    for (const value of [...Object.values(app.inputs), "手で書いた内容", "直した内容"]) assert.equal(kept.includes(value), false, "入力した本文を端末に残さない");
  });

  withScreen("再生成は、直した項目だけを次の下書きへ引き継ぎ、直していない項目は新しい結果にする", async (view) => {
    const { container, server } = view;
    const next = Object.fromEntries(Object.keys(app.generated).map((name) => [name, `新しい${name}`]));
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    assert.equal(sent(server, /\/drafts$/u)[0].body, undefined, "手で書いていなければ AI の本文から始める");
    const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === app.manual.label)[0].getAttribute("for");
    await type(byId(container, id), "直した内容");
    assert.equal(await waitUntil(() => sent(server, /^\/drafts\//u).length === 1 && editorSaved(container)), true);
    server.runOverrides = { result: { reference: "artifact-run-2", kind: "text", content: JSON.stringify(next) } };
    await sendAgain(view, app);
    assert.equal(await waitUntil(() => sent(server, /\/drafts$/u).length === 2 && editorSaved(container)), true);
    assert.equal(sent(server, /regenerations$/u)[0].path, "/ai-runs/run-1/regenerations");
    assert.deepEqual(JSON.parse(sent(server, /\/drafts$/u)[1].body.initial_text), { ...next, [app.manual.name]: "直した内容" });
    assert.ok(button(container, app.regenerate));
  });

  withScreen("直していなければ、再生成の下書きは新しい結果だけから始める", async (view) => {
    const { container, server } = view;
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    await sendAgain(view, app);
    assert.equal(await waitUntil(() => sent(server, /\/drafts$/u).length === 2 && editorSaved(container)), true);
    assert.deepEqual(sent(server, /\/drafts$/u).map(({ body }) => body), [undefined, undefined]);
  });

  withScreen("未公開なら、確認しても生成できず、理由を出す", async (view) => {
    await confirmInputs(view, app);
    assert.match(byId(view.container, `${app.featureId}-confirmed-title`).parentNode.textContent, /この機能はまだ公開されていません。生成は始まりません。/u);
    await submitForm(view.container);
    assert.deepEqual(sent(view.server, /ai-runs/u), []);
  }, { available: false });

  withScreen("生成前の編集が長すぎたら送信せず、その欄へフォーカスを移す", async (view) => {
    const { container, server } = view;
    await type(byId(container, app.manual.id), "🌱".repeat(app.limit + 1));
    await confirmInputs(view, app);
    await submitForm(container);
    assert.ok(messages(container, "alert").includes(`${app.manual.label}は${app.limit}文字以内で入力してください。編集内容は保持しています。`));
    assert.equal(document.activeElement.getAttribute("id"), app.manual.id);
    assert.deepEqual(sent(server, /ai-runs/u), []);
    await type(byId(container, app.manual.id), "🌱".repeat(app.limit));
    await submitForm(container);
    assert.equal(sent(server, /ai-runs$/u).length, 1);
  });

  withScreen("受付が分からないときは入力欄を閉じ、同じ依頼として確かめ直す", async (view) => {
    const { container, server } = view;
    server.acceptRun = () => { throw new TypeError("network"); };
    await type(byId(container, app.manual.id), "残す編集");
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => button(container, "受付状況を確認") !== undefined), true, container.textContent.slice(0, 600));
    assert.equal(byId(container, app.manual.id).value, "残す編集");
    assert.notEqual(byId(container, app.manual.id).getAttribute("disabled"), null);
    server.acceptRun = null;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    const [first, again] = sent(server, /\/ai-runs$/u);
    assert.equal(first.key, again.key, "同じ依頼の印で送り直す");
    assert.deepEqual(first.body, again.body);
    assert.equal(JSON.parse(sent(server, /\/drafts$/u)[0].body.initial_text)[app.manual.name], "残す編集");
  });

  withScreen("断られたら入力と編集を残し、もう一度生成できる", async (view) => {
    const { container, server } = view;
    server.acceptRun = () => json({ code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" }, 429);
    await type(byId(container, app.manual.id), "残す編集");
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => messages(container, "alert").some((message) => message.startsWith("利用枠を超えています。"))), true);
    assert.equal(byId(container, app.manual.id).value, "残す編集");
    for (const [id, value] of Object.entries(app.inputs)) assert.equal(byId(container, id).value, value);
    server.acceptRun = null;
    await sendAgain(view, app);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 900));
    assert.equal(sent(server, /\/ai-runs$/u).length, 2);
  });

  withScreen("生成前の編集のコピーは、結果どおりの案内を出す", ({ container }) => copyOutcomes(container, app.manual));
}

test("任意の項目が長すぎるときも、定義に文を書かずに、項目名とその項目の上限を伝える", async () => {
  const app = APPS["別の定義（任意の項目あり）"];
  const { container, unmount } = await open(app);
  const checked = async (value) => {
    await type(byId(container, "youroku-prior-record"), value);
    await press(button(container, "確認へ進む"));
    return messages(container, "alert");
  };
  try {
    for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
    assert.deepEqual(await checked("👍".repeat(21)), ["対象の年齢は20文字までです。"]);
    assert.equal(document.activeElement.getAttribute("id"), "youroku-prior-record");
    assert.deepEqual(await checked("👍".repeat(20)), []);
    assert.equal(byId(container, "youroku-privacy-title") === undefined, false);
  } finally {
    unmount();
  }
});

test("指導要録：生成前の編集のコピーは、結果どおりの案内を出す", async () => {
  const view = await open(YOUROKU);
  try { await copyOutcomes(view.container, { id: "youroku-cautions", label: "注意点" }); } finally { view.unmount(); }
});

test("製作レシピ：送信した本文が残っていない受付不明は、重複の警告を読んでから解除する", async () => {
  const app = APPS["製作レシピ"];
  const view = await open(app, { pendingKey: "前の依頼", ready: (container) => button(container, "受付不明を解除") !== undefined });
  const { container } = view;
  const dialog = () => findAll(container, (node) => node.tagName === "DIALOG")[0];
  try {
    await press(button(container, "受付不明を解除"));
    assert.match(dialog().textContent, /前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります/u);
    await press(button(container, "解除せず戻る"));
    assert.equal(dialog() === undefined, true);
    assert.ok(button(container, "受付不明を解除"));
    await press(button(container, "受付不明を解除"));
    await press(button(container, "解除する"));
    assert.equal(dialog() === undefined, true);
    assert.equal(button(container, "受付不明を解除") === undefined, true);
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true);
  } finally {
    view.unmount();
  }
});
