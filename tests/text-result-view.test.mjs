import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { TEXT_FIELD_FEATURE_IDS, TEXT_FIELD_LABELS, TEXT_FIELDS } from "../packages/contracts/dist/text-generation.js";
import { textResultCopyText, textResultView } from "../packages/contracts/dist/text-run.js";
import { TextResultBody } from "../apps/client/dist/types/app/text-result/components.js";

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const render = (featureId, content) => renderToStaticMarkup(createElement(TextResultBody, { featureId, content }));
const textOf = (html) => html.replace(/<[^>]+>/gu, " ");

const sampleOf = (featureId) => Object.fromEntries(TEXT_FIELDS[featureId].map((field) => [field, `${featureId}の${field}`]));
const samples = {
  mail: { subject: "園庭開放の中止について", body: "園庭開放の中止を了解しました。\n振替日は決まってから案内します。" },
  escaped: { subject: "<b>開放</b> & 中止", body: "a < b & c > d" },
  seisaku: sampleOf("seisaku"),
  youroku: sampleOf("youroku"),
};

test("文字の欄だけの機能の本文を、機能ごとの見出しと値の組で表示しJSONを出さない", () => {
  for (const featureId of TEXT_FIELD_FEATURE_IDS) {
    const value = sampleOf(featureId);
    const html = render(featureId, JSON.stringify(value));
    for (const field of TEXT_FIELDS[featureId]) {
      assert.match(html, new RegExp(`<dt>${TEXT_FIELD_LABELS[featureId][field]}</dt>`, "u"));
      assert.ok(textOf(html).includes(value[field]), `${featureId}.${field} の値が出る`);
    }
    assert.doesNotMatch(html, /[{}]|&quot;/u, `${featureId} はJSONの記号を出さない`);
    assert.doesNotMatch(html, new RegExp(TEXT_FIELDS[featureId].map((field) => `>${field}<`).join("|"), "u"), "内部の項目名を見出しにしない");
  }
});

const WHOLE_COPY = {
  mail: ["subject", "body"],
  seisaku: ["title", "materials", "preparation", "steps", "duration", "aim", "safety_notes", "how_to_play", "arrangement"],
  youroku: ["draft", "cautions", "revision_candidates"],
  kotoba: ["short_phrase", "accepting_phrase", "inviting_phrase", "points"],
  otayori: ["title", "body", "event_details"],
  denwa: ["opening", "script", "answers", "follow_ups"],
  hiyari: ["■summary", "■course", "■causes_environment", "■causes_people", "■causes_procedure", "■prevention"],
  asobi: ["■classic_play", "■arranged_play", "■instant_play", "■safety_notes"],
  hattatsu: ["■backgrounds", "■approaches", "■environment", "■records"],
};
const FIXED_COPY = {
  hattatsu: "\n\n■相談先の案内\nこの結果は診断ではありません。気になる様子が続くときは、まず園長や主任に相談してください。園の外では、市区町村の子育てや障害福祉の窓口、保健センター、児童発達支援センターに相談できます。",
};
const wholeCopy = (featureId, value) => WHOLE_COPY[featureId].map((name) => {
  const field = name.replace("■", "");
  return name === field ? value[field] : `■${TEXT_FIELD_LABELS[featureId][field]}\n${value[field]}`;
}).join("\n\n") + (FIXED_COPY[featureId] ?? "");

test("全体のコピーに入れる項目と、見出しを付けるかどうかは、機能ごとに決めたとおり", () => {
  assert.deepEqual(Object.keys(WHOLE_COPY).sort(), [...TEXT_FIELD_FEATURE_IDS].sort());
  for (const featureId of TEXT_FIELD_FEATURE_IDS) {
    const value = sampleOf(featureId);
    assert.equal(textResultCopyText(featureId, JSON.stringify(value)), wholeCopy(featureId, value), featureId);
  }
});

test("見出しつきのコピーは、保育者が空にした項目を見出しごと除く", () => {
  const value = { ...sampleOf("hiyari"), causes_people: " \n" };
  const copied = textResultCopyText("hiyari", JSON.stringify(value));
  assert.equal(copied, wholeCopy("hiyari", sampleOf("hiyari")).replace("■考えられる原因：人の動き\nhiyariのcauses_people\n\n", ""));
  assert.doesNotMatch(copied, /人の動き/u);
});

test("本文の記号はHTMLとして解釈せず文字として出す", () => {
  const html = render("mail", JSON.stringify(samples.escaped));
  assert.ok(html.includes("<dd>&lt;b&gt;開放&lt;/b&gt; &amp; 中止</dd>"));
  assert.ok(html.includes("<dd>a &lt; b &amp; c &gt; d</dd>"));
  assert.doesNotMatch(html, /<b>/u);
});

test("メール返信は件名・本文の順で、改行を保つ欄に出す", () => {
  const html = render("mail", JSON.stringify({ body: samples.mail.body, subject: samples.mail.subject }));
  assert.ok(html.indexOf("<dt>件名</dt>") < html.indexOf("<dt>本文</dt>"));
  assert.ok(html.includes("園庭開放の中止を了解しました。\n振替日"));
  assert.deepEqual(textResultView("mail", JSON.stringify(samples.mail)), {
    kind: "sections",
    sections: [
      { field: "subject", label: "件名", value: samples.mail.subject },
      { field: "body", label: "本文", value: samples.mail.body },
    ],
  });
});

test("項目の欠け・余分・壊れたJSON・未知の機能は「表示できない形式です」にし、元の本文を出さない", () => {
  const cases = [
    ["mail", JSON.stringify({ subject: "件名だけ" })],
    ["mail", JSON.stringify({ ...samples.mail, extra: "余分" })],
    ["mail", JSON.stringify({ subject: 1, body: "数値の件名" })],
    ["mail", "{\"subject\":"],
    ["mail", "ただの文字列"],
    ["youroku", JSON.stringify(samples.mail)],
    ["nurie", JSON.stringify(samples.mail)],
    ["unknown-feature", JSON.stringify(samples.mail)],
  ];
  for (const [featureId, content] of cases) {
    assert.deepEqual(textResultView(featureId, content), { kind: "unreadable" }, `${featureId}: ${content}`);
    const html = render(featureId, content);
    assert.match(html, /表示できない形式です/u);
    assert.doesNotMatch(html, /件名だけ|余分|数値の件名|ただの文字列|園庭開放|[{}]|&quot;/u);
  }
});

test("各機能の項目名の対応は契約の項目と過不足なく一致し、入力画面と共有する", async () => {
  for (const featureId of Object.keys(TEXT_FIELDS)) {
    assert.deepEqual(Object.keys(TEXT_FIELD_LABELS[featureId]), [...TEXT_FIELDS[featureId]]);
  }
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.mail), ["件名", "本文"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.seisaku), ["タイトル", "材料", "準備", "手順", "時間", "ねらい", "安全注意", "遊び方", "アレンジ"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.youroku), ["文案", "注意点", "修正候補"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.kotoba), ["短く伝える言い方", "気持ちを受け止めて選んでもらう言い方", "楽しく誘う言い方", "声をかけるときのポイント"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.otayori), ["題名", "本文", "日時・場所・持ち物のまとめ", "出す前に確かめること"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.denwa), ["最初のひとこと", "話す順の台本", "聞かれそうなことと答え方", "その場で約束せず持ち帰ること"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.hiyari), ["概要", "経緯", "考えられる原因：環境", "考えられる原因：人の動き", "考えられる原因：手順", "再発を防ぐ手立て", "報告の前に確かめること"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.asobi), ["定番の遊び", "ひと工夫した遊び", "準備なしですぐできる遊び", "安全の注意"]);
  assert.deepEqual(Object.values(TEXT_FIELD_LABELS.hattatsu), ["考えられる背景", "関わり方の案", "環境の工夫", "記録しておくとよいこと"]);
  const [mail, definition, youroku, editor] = await Promise.all([
    ...["mail-compose/components.tsx", "text-generation/compose-definition.ts", "youroku-compose/components.tsx"].map((file) => readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8")),
    readFile(new URL("../apps/client/app/shared-form/persistent-editor.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(editor, /TEXT_FIELD_LABELS\[featureId\]/u);
  assert.doesNotMatch(editor, /\?\? field\b/u);
  assert.match(definition, /return TEXT_FIELD_LABELS\[featureId\]\[field\];/u);
  assert.match(youroku, /TEXT_FIELD_LABELS\.youroku\[/u);
  assert.doesNotMatch(`${mail}\n${definition}\n${youroku}`, /fieldLabels=|OUTPUT_LABELS = \{/u);
});

test("AI結果の詳細と共有の確認は同じ部品で表示し、参照IDと共有IDを出さない", async () => {
  const [detail, editor] = await Promise.all([
    readFile(new URL("../apps/client/app/ai-results/components.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/shared-form/persistent-editor.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(detail, /<TextResultBody featureId=\{run\.featureId\}/u);
  assert.doesNotMatch(detail, /run\.result\.reference|>\{run\.result\.content\}</u);
  assert.match(editor, /<TextResultBody featureId=\{client\.scope\.featureId\}/u);
  assert.doesNotMatch(editor, /\{value\.snapshot\.id\}|>\{value\.snapshot\.content\}<|共有ID/u);
});
