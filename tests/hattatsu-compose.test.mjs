import assert from "node:assert/strict";
import test from "node:test";

import { json } from "./helpers/text-app-server.mjs";
import { hattatsuCompose } from "../apps/client/dist/types/app/hattatsu-compose/definition.js";
import { MANAGER_ROLES_LABEL } from "../packages/contracts/dist/index.js";
import { blankTextInputs, shownTextInputRows, textComposeRequest, textInputError } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const { APPS, button, byId, confirmInputs, editor, editorSaved, findAll, messages, open, press, sent, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { default: HattatsuRoute } = await import("../apps/client/dist/types/app/routes/hattatsu.js");

const CONSULTATION = "この結果は診断ではありません。気になる様子が続くときは、まず園長や主任に相談してください。園の外では、市区町村の子育てや障害福祉の窓口、保健センター、児童発達支援センターに相談できます。";
const APP = APPS["発達特性サポート"];
const { inputs, copy } = hattatsuCompose;
const near = { age: "4歳児", scene: "片づけの時間に泣く" };
const filled = { ...blankTextInputs(inputs), ...near };

test("発達特性サポートの画面：診断の代わりではないことと、名前と診断名を書かないこと、急ぐときは案をつくらないことを案内する", () => {
  const { lede, notice } = HattatsuRoute().props;
  assert.match(lede, /診断はしません。急ぐときは、先に119番など園の決まりの対応をしてください。$/u);
  assert.match(notice.details, /^医療の診断の代わりにはなりません。/u);
  assert.match(notice.details, /けいれんしている、呼んでも反応がない、息が苦しそう、頭を強く打ったときは、ここで案をつくらず、すぐに119番など、園の決まりの対応を/u);
  assert.match(notice.details, /大人から傷つけられているかもしれないときは、すぐに園長か主任に伝えてください。/u);
  assert.ok(notice.details.includes(`共有した内容を見られるのは、${MANAGER_ROLES_LABEL}、共有した本人だけです。`));
  for (const name of ["scene", "usual", "tried"]) assert.match(inputs[name].hint, /名前と、?(?:病気や障害の)?診断名は書かないでください。/u, name);
  assert.match(copy.privacyNotice, /^子どもの名前と、病気や障害の診断名が入っていないか確認してください。/u);
  assert.match(copy.run.failed, /急ぐときは、生成し直さずに、119番や園長への連絡など、園の決まりの対応を先に/u);
  assert.match(copy.run.draft, /診断ではありません。/u);
});

test("発達特性サポートの画面：足りない欄と長すぎる欄を名指しし、書いていない任意の欄は送らない", () => {
  assert.deepEqual(shownTextInputRows(inputs, filled), [["age"], ["scene"], ["usual"], ["tried"]]);
  assert.deepEqual(textInputError(hattatsuCompose, blankTextInputs(inputs)), { field: "age", message: "年齢を入力してください。" });
  assert.deepEqual(textInputError(hattatsuCompose, { ...filled, scene: " " }), { field: "scene", message: "困っている場面を入力してください。" });
  assert.deepEqual(textInputError(hattatsuCompose, { ...filled, usual: "あ".repeat(1001) }), { field: "usual", message: "ふだんの様子は1000文字までです。" });
  assert.deepEqual(textComposeRequest(hattatsuCompose, filled), { kind: "accepted", input: near });
});

test("発達特性サポートの画面：相談先の案内を書きかえられない形で下書きに出し、コピーと共有した内容にも同じ文で入れる", async () => {
  const view = await open(APP);
  const { container, server } = view;
  const written = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async (text) => { written.push(text); } }, configurable: true });
  const definitions = () => findAll(editor(container), (node) => node.tagName === "DD").map((node) => node.textContent);
  try {
    await confirmInputs(view, APP);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    assert.deepEqual(definitions(), [CONSULTATION]);
    assert.equal(findAll(editor(container), (node) => node.tagName === "TEXTAREA").length, 4, "書ける欄は AI が書いた4項目だけ");
    assert.equal(findAll(container, (node) => node.tagName === "PRE").some((node) => node.textContent.includes("児童発達支援センター")), false, "AI が生成した原文には入れない");

    const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === "関わり方の案")[0].getAttribute("for");
    await type(byId(container, id), "・直した案");
    assert.equal(await waitUntil(() => sent(server, /^\/drafts\//u).length === 1 && editorSaved(container)), true);
    assert.equal(sent(server, /^\/drafts\//u)[0].body.text.includes("児童発達支援センター"), false, "固定の文は下書きに保存しない");
    assert.deepEqual(definitions(), [CONSULTATION]);

    await press(button(editor(container), "コピー"));
    assert.equal(await waitUntil(() => written.length === 1), true);
    assert.ok(written[0].includes("\n\n■関わり方の案\n・直した案\n\n"));
    assert.ok(written[0].endsWith(`\n\n■相談先の案内\n${CONSULTATION}`));

    assert.ok(editor(container).textContent.includes(`共有した内容を見られるのは、${MANAGER_ROLES_LABEL}、共有した本人だけです。`));
    await press(button(container, "管理者に共有"));
    assert.equal(await waitUntil(() => container.textContent.includes("共有しました。")), true);
    assert.deepEqual(definitions().filter((text) => text === CONSULTATION).length, 2);
    assert.deepEqual(messages(container, "alert"), []);
  } finally {
    view.unmount();
    delete globalThis.navigator.clipboard;
  }
});

test("発達特性サポートの画面：入力を変えなくても、送るたびに個人情報の確認を通らないと生成できない", async () => {
  const view = await open(APP);
  const { container, server } = view;
  const disabled = (name) => button(container, name).getAttribute("disabled") !== null;
  const runs = () => sent(server, /\/(?:ai-runs|regenerations)$/u);
  const confirm = async () => {
    await press(button(container, "確認へ進む"));
    assert.ok(container.textContent.includes(copy.privacyNotice));
    assert.equal(disabled(runs().length === 0 ? APP.generate : APP.regenerate), true, "確認の途中では送れない");
    await press(button(container, "確認して続ける"));
  };
  try {
    for (const [id, value] of Object.entries(APP.inputs)) await type(byId(container, id), value);
    for (const count of [1, 2, 3]) {
      await confirm();
      await submitForm(container);
      assert.equal(await waitUntil(() => runs().length === count && editorSaved(container) && button(container, APP.regenerate) !== undefined), true);
      assert.equal(disabled(APP.regenerate), true, `${count}回目のあと`);
      await submitForm(container);
      assert.equal(runs().length, count, "確認を通らずに送信の操作をしても送らない");
    }
    assert.equal(byId(container, "hattatsu-scene").value ?? byId(container, "hattatsu-scene").defaultValue, APP.inputs["hattatsu-scene"], "入力は残る");
  } finally { view.unmount(); }
});

test("発達特性サポートの画面：返事を待つ間は次の確認を始められず、断られたら確認からやり直す", async () => {
  const view = await open(APP);
  const { container, server } = view;
  const waiting = Promise.withResolvers();
  const disabled = (name) => button(container, name).getAttribute("disabled") !== null;
  try {
    server.acceptRun = () => waiting.promise;
    await confirmInputs(view, APP);
    await submitForm(container);
    assert.equal(await waitUntil(() => sent(server, /ai-runs$/u).length === 1), true);
    assert.equal(disabled("確認へ進む"), true);
    assert.equal(button(container, "確認して続ける") === undefined, true);
    assert.equal(byId(container, "hattatsu-confirmed-title") === undefined, true, "送った時点で、前の確認は使い終わる");
    waiting.resolve(json({ code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" }, 429));
    assert.equal(await waitUntil(() => messages(container, "alert").length > 0), true);
    assert.deepEqual([disabled("確認へ進む"), disabled(APP.generate)], [false, true]);
  } finally { view.unmount(); }
});

test("発達特性サポートの画面：下書きを読めなくても、AI の結果のそばに相談先の案内を1つだけ出す", async () => {
  const view = await open(APP);
  const { container, server } = view;
  try {
    server.intercept = ({ path }) => path.endsWith("/drafts") ? json({}, 503) : undefined;
    await confirmInputs(view, APP);
    await submitForm(container);
    assert.equal(await waitUntil(() => editor(container) !== undefined && messages(editor(container), "alert").length > 0), true, container.textContent);
    assert.ok(findAll(container, (node) => node.tagName === "PRE").length > 0, "AI の結果は画面に残る");
    assert.deepEqual(findAll(container, (node) => node.tagName === "DD").map((node) => node.textContent), [CONSULTATION]);
  } finally { view.unmount(); }
});

test("発達特性サポートの画面：下書きを読み込む間も、読めたあとに保存できなくても、相談先の案内はちょうど1つ出す", async () => {
  const view = await open(APP);
  const { container, server } = view;
  const waiting = Promise.withResolvers();
  const guides = () => findAll(container, (node) => node.tagName === "DD").map((node) => node.textContent);
  try {
    server.intercept = ({ path }) => path.endsWith("/drafts") ? waiting.promise : undefined;
    await confirmInputs(view, APP);
    await submitForm(container);
    assert.equal(await waitUntil(() => findAll(container, (node) => node.tagName === "PRE").length > 0), true);
    assert.equal(editorSaved(container), false, "下書きはまだ読めていない");
    assert.deepEqual(guides(), [CONSULTATION], "読み込み中");
    server.intercept = ({ path, method }) => path.startsWith("/drafts/") && method !== "GET" ? json({}, 503) : undefined;
    waiting.resolve(undefined);
    const edited = () => findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === "関わり方の案")[0];
    assert.equal(await waitUntil(() => editor(container) !== undefined && edited() !== undefined), true);
    await type(byId(container, edited().getAttribute("for")), "・直した案");
    assert.equal(await waitUntil(() => sent(server, /^\/drafts\//u).length > 0 && messages(editor(container), "alert").length > 0), true);
    assert.deepEqual(guides(), [CONSULTATION], "保存の失敗");
  } finally { view.unmount(); }
});

test("発達特性サポートの画面：受付を断られたあとの送り直しも、確認からやり直す", async () => {
  const view = await open(APP);
  const { container, server } = view;
  try {
    server.acceptRun = () => json({ code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" }, 429);
    await confirmInputs(view, APP);
    await submitForm(container);
    assert.equal(await waitUntil(() => messages(container, "alert").length > 0), true);
    assert.equal(button(container, APP.generate).getAttribute("disabled") !== null, true);
    assert.ok(button(container, "確認へ進む"));
  } finally { view.unmount(); }
});
