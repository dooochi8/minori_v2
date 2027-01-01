import assert from "node:assert/strict";
import test from "node:test";

import { draftEditor } from "./helpers/draft-editor-screen.mjs";

const { EHON, button, byId, confirmInputs, contracts, editorSaved, findAll, messages, open, press, sent, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { ehonCompose } = await import("../apps/client/dist/types/app/ehon-compose/definition.js");
const { structuredRunView } = await import("../apps/client/dist/types/app/text-generation/structured-definition.js");

const [RAINY, THREE] = contracts.EHON_FIXTURES;
const TWO_BOOKS = { books: RAINY.books, note: contracts.ehonNote(2) };
const OPENED = "?runId=run-1&organizationId=garden-1";

const openDraft = (generated) => open({ ...EHON, generated }, {
  search: OPENED, ready: editorSaved,
  prepare: (server) => {
    server.runs = 1;
    const sources = generated.books.map(({ source_url: url, title }) => ({ url, title, retrieved_at: "2026-12-31T00:00:00.000Z", cited_texts: [] }));
    server.runOverrides = { result: { reference: "artifact-run-1", kind: "text", content: contracts.encodeSearchedOutput({ output: JSON.stringify(generated), sources }) } };
  },
});
const bookSections = (container) => findAll(draftEditor(container), (node) => node.getAttribute("class") === "ehon-book");
const headingOf = (section) => findAll(section, (node) => node.tagName === "H4")[0].textContent;
const linksIn = (node) => findAll(node, (child) => child.tagName === "A" && child.textContent.startsWith("確かめたページ"));
const field = (section, label) => byId(section, findAll(section, (node) => node.tagName === "LABEL" && node.textContent === label)[0].getAttribute("for"));
const lastSaved = (server) => JSON.parse(sent(server, /^\/drafts\//u).at(-1).body.text);
const savedTimes = (container, server, times) => waitUntil(() => sent(server, /^\/drafts\//u).length === times && editorSaved(container));

test("条件を確かめてから探し、書いた条件だけを送り、本ごとの下書きを出す", async () => {
  const view = await open(EHON);
  const { container, server } = view;
  try {
    assert.equal(button(container, EHON.generate).getAttribute("disabled") !== null, true, "確認の前は探せない");
    assert.match(container.textContent, /入力をもとにした言葉でウェブを検索します。/u);
    await confirmInputs(view, { ...EHON, inputs: { ...EHON.inputs, "ehon-scene": "" } });
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));
    const { scene: _scene, ...written } = EHON.input;
    assert.deepEqual(sent(server, /\/ai-runs$/u).map(({ body }) => body), [{ feature_id: "ehon", input: written, file_ids: [] }]);
    assert.deepEqual(bookSections(container).map(headingOf), ["1冊目", "2冊目", "3冊目"]);
  } finally {
    view.unmount();
  }
});

test("確かめたページは、どこのページかを書いたリンクで、別の画面に開き、開いた先へ元の画面の URL を渡さない", async () => {
  const view = await openDraft(TWO_BOOKS);
  try {
    const [first] = linksIn(bookSections(view.container)[0]);
    assert.deepEqual([first.textContent, first.getAttribute("href"), first.getAttribute("target"), first.getAttribute("rel")],
      ["確かめたページ（publisher.example）", RAINY.books[0].source_url, "_blank", "noreferrer"]);
    assert.ok(draftEditor(view.container).textContent.includes("書名のほかは、AIが書いたものです。「確かめたページ」を開いて確かめてください。"), "作者や出版社まで確かめたと読ませない");
    assert.ok(view.container.textContent.includes("書名をウェブのページで確かめた本は2冊でした。3冊には届いていません。"));
    const original = findAll(view.container, (node) => node.tagName === "DETAILS" && node.textContent.includes("AIが生成したままの結果"))[0];
    assert.equal(linksIn(original).length, 2, "AI の元の結果にも、同じリンクを出す");
    assert.doesNotMatch(view.container.textContent, /source_url|cited_texts|\{"/u);
  } finally {
    view.unmount();
  }
});

test("本を直して外すと、残りの本に番号を振り直して保存し、読み上げの位置を見失わず、最後の1冊は外せない", async () => {
  const view = await openDraft(TWO_BOOKS);
  const { container, server } = view;
  try {
    await type(field(bookSections(container)[1], "読み聞かせのコツ"), "音をまねして読む");
    assert.equal(await savedTimes(container, server, 1), true);
    assert.deepEqual(lastSaved(server), { ...TWO_BOOKS, books: [RAINY.books[0], { ...RAINY.books[1], reading_tips: "音をまねして読む" }] });

    await press(button(bookSections(container)[0], "この本を外す"));
    assert.equal(await savedTimes(container, server, 2), true);
    assert.deepEqual(lastSaved(server), { books: [{ ...RAINY.books[1], reading_tips: "音をまねして読む" }], note: "" });
    assert.deepEqual(bookSections(container).map((section) => [headingOf(section), field(section, "書名").value]), [["1冊目", RAINY.books[1].title]]);
    assert.equal(document.activeElement.textContent, "絵本（1冊）");
    assert.equal(button(bookSections(container)[0], "この本を外す") === undefined, true);

    assert.deepEqual(messages(container, "status").filter((text) => text.includes("外しました")), [`「${RAINY.books[0].title}」を外しました。`]);
    await type(field(bookSections(container)[0], "選んだ理由"), "外した後に直した");
    assert.equal(await savedTimes(container, server, 3), true);
    await press(button(container, "元に戻す"));
    assert.equal(await savedTimes(container, server, 4), true);
    assert.deepEqual(lastSaved(server), { ...TWO_BOOKS, books: [RAINY.books[0], { ...RAINY.books[1], reading_tips: "音をまねして読む", reason: "外した後に直した" }] }, "元の順に戻し、外した後の編集は残す");
    assert.equal(document.activeElement.textContent, "絵本（2冊）");
    assert.equal(button(container, "元に戻す") === undefined, true);
  } finally {
    view.unmount();
  }
});

test("続けて外した本は、後に外したものから順に、元の並びへ戻せる", async () => {
  const view = await openDraft({ books: THREE.books, note: "" });
  const { container, server } = view;
  const titles = () => bookSections(container).map((section) => field(section, "書名")).map(({ value, defaultValue }) => value ?? defaultValue);
  const removedNotice = () => messages(container, "status").filter((text) => text.includes("外しました"));
  const [first, , third] = THREE.books.map(({ title }) => title);
  try {
    await type(field(bookSections(container)[1], "書名"), "");
    assert.equal(await savedTimes(container, server, 1), true);
    await press(button(bookSections(container)[0], "この本を外す"));
    await press(button(bookSections(container)[0], "この本を外す"));
    assert.equal(await waitUntil(() => editorSaved(container) && lastSaved(server).books.length === 1), true);
    assert.deepEqual([titles(), removedNotice()], [[third], ["書名のない本を外しました。"]]);
    await press(button(container, "元に戻す"));
    assert.deepEqual([titles(), removedNotice()], [["", third], [`「${first}」を外しました。`]]);
    await press(button(container, "元に戻す"));
    assert.deepEqual([titles(), removedNotice()], [[first, "", third], []]);
    assert.equal(await waitUntil(() => editorSaved(container) && lastSaved(server).books.length === 3), true);
    assert.deepEqual(lastSaved(server).books, [THREE.books[0], { ...THREE.books[1], title: "" }, THREE.books[2]]);
  } finally {
    view.unmount();
  }
});

test("欄を空にしても保存でき、長すぎる文は、打った内容を残して理由を伝え、短くするまで保存しない", async () => {
  const view = await openDraft({ books: THREE.books, note: "" });
  const { container, server } = view;
  try {
    const reason = field(bookSections(container)[0], "選んだ理由");
    await type(reason, "");
    assert.equal(await savedTimes(container, server, 1), true);
    assert.equal(lastSaved(server).books[0].reason, "");
    const tooLong = "あ".repeat(contracts.EHON_DRAFT_TEXT_MAX_LENGTH + 1);
    await type(reason, tooLong);
    assert.deepEqual(messages(draftEditor(container), "alert"), ["1つの欄は4096文字までです。1冊目の選んだ理由を短くするまで保存しません。"]);
    assert.equal(field(bookSections(container)[0], "選んだ理由").value.length, tooLong.length, "打った内容を黙って消さない");
    assert.equal(sent(server, /^\/drafts\//u).length, 1);
    await type(reason, "短くした");
    assert.equal(await savedTimes(container, server, 2), true);
    assert.equal(lastSaved(server).books[0].reason, "短くした");
    assert.deepEqual(messages(draftEditor(container), "alert"), []);
  } finally {
    view.unmount();
  }
});

test("1冊ごとのコピーと全体のコピーに、確かめたページのリンクを含める", async () => {
  const view = await openDraft(TWO_BOOKS);
  const { container } = view;
  const written = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async (text) => { written.push(text); } }, configurable: true });
  try {
    await press(button(container, "2冊目をコピー"));
    assert.equal(written[0].startsWith(`書名：${RAINY.books[1].title}\n`) && written[0].endsWith(`確かめたページ：${RAINY.books[1].source_url}`), true, written[0]);
    await press(button(draftEditor(container), "コピー"));
    assert.equal(written[1], contracts.textResultCopyText("ehon", JSON.stringify(TWO_BOOKS)));
  } finally {
    delete globalThis.navigator.clipboard;
    view.unmount();
  }
});

test("1冊も見つからない、確かめられない、断られた、取り消されたを、別の文で伝える", () => {
  const run = { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "ehon", status: "failed", settlementStatus: "settled", result: null, artifactIds: [] };
  const endings = ["empty", "failed", "refused", "cancelled"].map((kind) => structuredRunView(ehonCompose, { kind: "ready", run: { ...run, outcome: { kind, code: kind === "cancelled" ? null : "test" } } }));
  assert.deepEqual(endings.map(({ kind }) => kind), ["empty", "failed", "refused", "cancelled"]);
  assert.equal(new Set(endings.map(({ message }) => message)).size, 4);
  assert.match(endings[0].message, /見つかりませんでした。題材を短い言葉にするか/u);
  assert.match(endings[1].message, /確かめられない本は出しません。/u);
  assert.match(endings[1].message, /園のAIの設定を確かめてください。$/u, "検索が使えない設定のときに、言葉を変えるだけで終わらせない");
});
