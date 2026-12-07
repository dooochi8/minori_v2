import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const hints = await import("../apps/client/dist/types/app/privacy-hints.js");

const shouldFind = [
  ["phone", "連絡先は090-1234-5678です。"],
  ["phone", "園の電話 03-1234-5678 までお願いします。"],
  ["phone", "０３－１２３４－５６７８"],
  ["phone", "09012345678に折り返してください"],
  ["phone", "(03)1234-5678"],
  ["phone", "+81 90-1234-5678"],
  ["phone", "0120-123-456"],
  ["email", "taro.yamada@example.co.jp に送ってください"],
  ["email", "ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ"],
  ["postal", "〒100-0001"],
  ["postal", "郵便番号 1000001"],
  ["postal", "送り先は100-0001です"],
  ["address", "東京都千代田区千代田1-1"],
  ["address", "港区芝公園4-2-8に集合"],
  ["address", "桜町2丁目3番地"],
  ["address", "5番12号"],
  ["name", "たろうくんが熱を出しました"],
  ["name", "花子ちゃんのお迎え"],
  ["name", "山田様"],
  ["name", "ユイちゃんと遊びました"],
  ["name", "佐藤さんから連絡がありました"],
  ["name", "翔君は元気です"],
  ["name", "さくらちゃん"],
];

const shouldNotFind = [
  "2026年12月7日に遠足があります。",
  "日付は2026-12-07です。",
  "2026/12/07",
  "12/7 10:30 集合",
  "9時30分に集合、08:45 開門",
  "参加費は10,000円です。",
  "¥3,000 を持参",
  "3歳児クラス",
  "対象は3-4歳です。",
  "1-2歳の子ども",
  "0歳児クラスは20名",
  "100-2000円の範囲",
  "お母さんとお父さんへ",
  "皆さん、みなさま、保護者様",
  "赤ちゃんのお昼寝",
  "お子さんの様子",
  "園での様子を伝えます。",
  "同様に対応します。",
  "たくさんの写真",
  "宿題をちゃんとやる",
  "みんなでさんぽに行きました",
  "第3回の保護者会",
  "電話をください。メールでも連絡できます。",
  "先生に相談してください",
  "お客様各位",
];

test("当たるべき例は、決めた種類で必ず当たる", () => {
  for (const [kind, input] of shouldFind) {
    const found = hints.findPrivacyHints([input]).map((hint) => hint.kind);
    assert.ok(found.includes(kind), `${input} は ${kind} として当たるはず: ${JSON.stringify(found)}`);
  }
});

test("日付・時刻・金額・年齢・一般の呼びかけは、どの種類にも当たらない", () => {
  for (const input of shouldNotFind) {
    assert.deepEqual(hints.findPrivacyHints([input]), [], `${input} は当たらないはず`);
  }
});

test("見つかった部分は伏せて示し、敬称と区切りだけ残す", () => {
  const found = hints.findPrivacyHints(["山田様", "090-1234-5678 / taro@example.com / 〒100-0001"]);
  const byKind = Object.fromEntries(found.map((hint) => [hint.kind, hint.masked]));
  assert.deepEqual(byKind.name, ["●●様"]);
  assert.deepEqual(byKind.phone, ["●●●-●●●●-●●●●"]);
  assert.deepEqual(byKind.email, ["●●●●@●●●●●●●.●●●"]);
  assert.deepEqual(byKind.postal, ["〒●●●-●●●●"]);
  for (const hint of found) {
    for (const excerpt of hint.masked) assert.doesNotMatch(excerpt, /[0-9a-z山田]/u, `伏せ字に元の文字が残っている: ${excerpt}`);
  }
});

test("種類ごとに1行の案内にまとめ、4件目からは件数だけ出す", () => {
  const few = hints.findPrivacyHints(["090-1111-1111 と 03-3333-3333", "090-1111-1111"]);
  assert.equal(few.length, 1);
  assert.equal(hints.privacyHintText(few[0]), "電話番号らしい文字があります（●●●-●●●●-●●●●、●●-●●●●-●●●●）");
  const many = hints.findPrivacyHints(["090-1111-1111 090-2222-2222 03-3333-3333 0120-555-555"]);
  assert.equal(hints.privacyHintText(many[0]), "電話番号らしい文字があります（●●●-●●●●-●●●●、●●●-●●●●-●●●●、●●-●●●●-●●●● ほか1件）");
});

test("何も見つからない入力では案内を出さない", () => {
  assert.deepEqual(hints.findPrivacyHints(["", "明日のおやつは持参でお願いします。"]), []);
});

test("判定は端末内だけで動き、送信・保存の処理を持たない", async () => {
  const source = await readFile(new URL("../apps/client/app/privacy-hints.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /^\s*import\s/mu, "判定のモジュールはほかのモジュールを読み込まない");
  assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|caches|document\.cookie)\b/u);
  const component = await readFile(new URL("../apps/client/app/mail-compose/components.tsx", import.meta.url), "utf8");
  const uses = component.split("\n").filter((line) => /findPrivacyHints|privacyHintText|PRIVACY_HINTS_LEAD/u.test(line));
  assert.ok(uses.length > 0, "メール返信の確認画面から使っているはず");
  for (const line of uses) assert.doesNotMatch(line, /\b(fetch|mailWire|mailInputToWire|setItem|rememberMailArtifact)\b/u, `判定結果を送信・保存に渡さない: ${line}`);
});
