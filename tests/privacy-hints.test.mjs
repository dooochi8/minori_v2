import assert from "node:assert/strict";
import test from "node:test";

const hints = await import("../apps/client/dist/types/app/privacy-hints.js");

const shouldFind = [
  ["連絡先は090-1234-5678です。", "phone", "●●●-●●●●-●●●●"],
  ["園の電話 03-1234-5678 までお願いします。", "phone", "●●-●●●●-●●●●"],
  ["０３－１２３４－５６７８", "phone", "●●-●●●●-●●●●"],
  ["０９０ー１２３４ー５６７８", "phone", "●●●-●●●●-●●●●"],
  ["090‐1234‐5678", "phone", "●●●-●●●●-●●●●"],
  ["090−1234−5678", "phone", "●●●-●●●●-●●●●"],
  ["TEL 090 1234 5678 まで", "phone", "●●● ●●●● ●●●●"],
  ["090.1234.5678", "phone", "●●●.●●●●.●●●●"],
  ["090-1234-5678 3歳の子です", "phone", "●●●-●●●●-●●●●"],
  ["09012345678に折り返してください", "phone", "●●●●●●●●●●●"],
  ["(03)1234-5678", "phone", "(●●)●●●●-●●●●"],
  ["+81 90-1234-5678", "phone", "+●● ●●-●●●●-●●●●"],
  ["0120-123-456", "phone", "●●●●-●●●-●●●"],
  ["taro.yamada@example.co.jp に送ってください", "email", "●●●●.●●●●●●@●●●●●●●.●●.●●"],
  ["ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ", "email", "●●●●@●●●●●●●.●●●"],
  ["〒100-0001", "postal", "〒●●●-●●●●"],
  ["〒１００ー０００１", "postal", "〒●●●-●●●●"],
  ["郵便番号 1000001", "postal", "郵便番号 ●●●●●●●"],
  ["送り先は100-0001です", "postal", "●●●-●●●●"],
  ["東京都千代田区千代田1-1", "address", "●●●●●●●●●●●-●"],
  ["東京都千代田区丸の内1-1-1", "address", "●●●●●●●●●●●-●-●"],
  ["横浜市青葉区あざみ野2-3", "address", "●●●●●●●●●●●-●"],
  ["千代田区丸の内一丁目", "address", "●●●●●●●●●●"],
  ["港区芝公園4-2-8に集合", "address", "●●●●●●-●-●"],
  ["桜町2丁目3番地", "address", "●●●●●●●●"],
  ["5番12号", "address", "●●●●●"],
  ["たろうくんが熱を出しました", "name", "●●●くん"],
  ["たろうくんから連絡です", "name", "●●●くん"],
  ["花子ちゃんのお迎え", "name", "●●ちゃん"],
  ["山田様", "name", "●●様"],
  ["山田 様", "name", "●●様"],
  ["ユイちゃんと遊びました", "name", "●●ちゃん"],
  ["佐藤さんから連絡がありました", "name", "●●さん"],
  ["佐藤さん宅", "name", "●●さん"],
  ["翔君は元気です", "name", "●君"],
  ["さくらちゃん", "name", "●●●ちゃん"],
  ["田中さんからのお知らせ", "name", "●●さん"],
  ["山中さんから", "name", "●●さん"],
  ["緒方様", "name", "●●様"],
  ["弥生さん", "name", "●●さん"],
  ["まさるくん", "name", "●●●くん"],
  ["ゆいちゃんと遊んだ", "name", "●●ちゃん"],
  ["090 - 1234 - 5678", "phone", "●●● - ●●●● - ●●●●"],
  ["ももちゃんがぞうさんを描いた", "name", "●●ちゃん"],
  ["ことりちゃん", "name", "●●●ちゃん"],
  ["ひばりちゃん", "name", "●●●ちゃん"],
  ["つばめちゃん", "name", "●●●ちゃん"],
  ["たかくん", "name", "●●くん"],
  ["こはるちゃん", "name", "●●●ちゃん"],
  ["レオくん", "name", "●●くん"],
  ["馬さん", "name", "●さん"],
  ["星さん", "name", "●さん"],
  ["鶴さん", "name", "●さん"],
  ["とうまくん", "name", "●●●くん"],
  ["そうまくん", "name", "●●●くん"],
  ["ゆうしくん", "name", "●●●くん"],
  ["こうしくん", "name", "●●●くん"],
  ["ゆいかちゃん", "name", "●●●ちゃん"],
  ["かさいくん", "name", "●●●くん"],
  ["わかばちゃん", "name", "●●●ちゃん"],
  ["ありすちゃん", "name", "●●●ちゃん"],
  ["けんぞうくん", "name", "●●●●くん"],
  ["かねこさん", "name", "●●●さん"],
  ["よしかちゃん", "name", "●●●ちゃん"],
  ["としかちゃん", "name", "●●●ちゃん"],
  ["ともぞうくん", "name", "●●●●くん"],
  ["たかぞうくん", "name", "●●●●くん"],
  ["やぞうくん", "name", "●●●くん"],
  ["ひでとらくん", "name", "●●●●くん"],
  ["たかとらくん", "name", "●●●●くん"],
  ["やはちさん", "name", "●●●さん"],
  ["ごうしくん", "name", "●●●くん"],
  ["こひめちゃん", "name", "●●●ちゃん"],
  ["あやひめちゃん", "name", "●●●●ちゃん"],
  ["ことらくん", "name", "●●●くん"],
  ["よねこさん", "name", "●●●さん"],
  ["たいようくん", "name", "●●●●くん"],
  ["太陽くん", "name", "●●くん"],
  ["にじちゃん", "name", "●●ちゃん"],
  ["虹ちゃん", "name", "●ちゃん"],
  ["ほたるちゃん", "name", "●●●ちゃん"],
  ["ひめちゃん", "name", "●●ちゃん"],
  ["とらくん", "name", "●●くん"],
  ["虎くん", "name", "●くん"],
  ["いるかちゃん", "name", "●●●ちゃん"],
  ["すずめちゃん", "name", "●●●ちゃん"],
  ["アリくん", "name", "●●くん"],
  ["チョウさん", "name", "●●●さん"],
  ["熊さん", "name", "●さん"],
  ["亀さん", "name", "●さん"],
];

const shouldNotFind = [
  "2026年12月7日に遠足があります。",
  "日付は2026-12-07です。",
  "2026/12/07",
  "12/7 10:30 集合",
  "9時30分に集合、08:45 開門",
  "10:00-12:00 の間",
  "参加費は10,000円です。",
  "¥3,000 を持参",
  "3歳児クラス",
  "対象は3-4歳です。",
  "1-2歳の子ども",
  "0歳児クラスは20名",
  "100-2000円の範囲",
  "身長100-120cm",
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
  "年長さん、年中さん、年少さん、ひよこ組さん",
  "保育士さん、職員さん、看護師さん、運転手さん、パン屋さん",
  "ご苦労様です。お世話様でした。ご馳走様。お陰様で元気です。お疲れ様です。",
  "ごちそうさまでした",
  "弟くんと妹ちゃん、いもうとちゃん",
  "くまさんとうさぎさん、おまわりさん、サンタさん",
  "注文番号123-4567",
  "ID 123-4567",
  "受付番号0001234567",
  "市場1-2で待ち合わせ",
  "町内会3-4班",
  "担任様、生徒さん、子供さん、ご両親様、ご主人様、旦那さん、大工さん、ご父兄様",
  "ほいくえんさん、おともだちさん、みんなちゃん",
  "注文番号0312345678",
  "会員ID 0901234567",
  "No.0312345678",
  "口座 0123456789",
  "ぞうさん、ライオンくん、たぬきさん、ねこちゃん、ペンギンさん、パンダさん、かえるくん、おにさん、おひめさま",
  "ぞうさんとライオンくん",
  "もりのくまさん、おそとのぞうさん、すきなきつねさん、うみのくじらさん",
  "子ぞうさん、子ねこちゃん、こぐまちゃん、森のくまさん",
  "うまさん、うしさん、ありさん、おうまさん",
  "しろくまくん、シロクマくん、くろねこさん、しろうさぎさん、あかおにさん、あおおにくん、うみがめさん、あおむしくん、いもむしくん、ありんこさん",
  "しらゆきひめさま、にんぎょひめさま、かぐやひめさま、子豚ちゃん、子猫ちゃん、子犬くん、鳥さん、魚さん",
];

const animalAndRoleBases = [
  "ぞう", "ゾウ", "象", "ライオン", "らいおん", "たぬき", "タヌキ", "狸", "ねこ", "ネコ", "猫", "ペンギン", "ぺんぎん",
  "パンダ", "かえる", "カエル", "蛙", "いぬ", "イヌ", "犬", "きつね", "狐", "くじら", "ワニ", "キリン", "コアラ",
  "こぶた", "こねこ", "こいぬ", "こぐま", "ひよこ", "にわとり", "あひる", "りす", "しまうま", "ふくろう", "かめ", "カメ",
  "わん", "にゃんこ", "おに", "鬼", "おひめ", "おうじ", "まじょ", "魔女", "にんじゃ", "忍者", "かいぞく", "おばけ",
  "ゆきだるま", "トナカイ", "ロボット", "きょうりゅう", "恐竜", "おつき", "おほし", "ちょうちょ", "てんとうむし",
];

test("動物や登場人物・役の呼び名は、ひらがな・カタカナ・漢字のどれでも、どの敬称を付けても名前に当たらない", () => {
  const honorifics = ["さん", "くん", "ちゃん", "さま", "様", "君"];
  const flagged = animalAndRoleBases.flatMap((base) => honorifics.map((honorific) => `${base}${honorific}`))
    .filter((input) => hints.findPrivacyHints([input]).some((hint) => hint.kind === "name"));
  assert.deepEqual(flagged, []);
});

test("動物の呼び名と名前が並んでも、名前だけを数える", () => {
  const found = hints.findPrivacyHints(["配役：ぞうさん＝たろうくん、ライオンくん＝花子ちゃん"]);
  assert.deepEqual(found, [{ kind: "name", masked: ["●●●くん", "●●ちゃん"] }]);
  assert.deepEqual(hints.findPrivacyHints(["けんたくんやぞうさん、ゆいちゃんとくまさん"]), [{ kind: "name", masked: ["●●●くん", "●●ちゃん"] }]);
});

test("当たるべき例は、決めた種類で、決めた範囲を伏せて当たる", () => {
  for (const [input, kind, masked] of shouldFind) {
    const found = hints.findPrivacyHints([input]);
    const hint = found.find((candidate) => candidate.kind === kind);
    assert.ok(hint, `${input} は ${kind} として当たるはず: ${JSON.stringify(found)}`);
    assert.deepEqual(hint.masked, [masked], input);
  }
});

test("日付・時刻・金額・年齢・一般の呼びかけ・番号は、どの種類にも当たらない", () => {
  for (const input of shouldNotFind) {
    assert.deepEqual(hints.findPrivacyHints([input]), [], `${input} は当たらないはず`);
  }
});

test("同じ箇所を2つの種類で数えず、入力欄の境界をまたいで1つにしない", () => {
  assert.deepEqual(hints.findPrivacyHints(["港区03-1234-5678"]).map((hint) => hint.kind), ["phone"]);
  assert.deepEqual(hints.findPrivacyHints(["桜町", "3人で参加します"]), []);
  assert.deepEqual(hints.findPrivacyHints(["郵便番号", "1000001"]), []);
});

test("伏せ字には元の文字が残らず、敬称と区切りと〒だけ残る", () => {
  const found = hints.findPrivacyHints(["山田様", "090-1234-5678 / taro@example.com / 〒100-0001 / 桜町2丁目3番地"]);
  assert.deepEqual(found.map((hint) => hint.kind), ["name", "email", "phone", "postal", "address"]);
  for (const hint of found) {
    for (const excerpt of hint.masked) assert.match(excerpt, /^[●\-.@ ()〒+]*(?:様)?$/u, `伏せ字に元の文字が残っている: ${excerpt}`);
  }
});

test("種類ごとに1行の案内にまとめ、4件目からは件数だけ出し、読み上げには件数を渡す", () => {
  const few = hints.findPrivacyHints(["090-1111-1111 と 03-3333-3333", "090-1111-1111"]);
  assert.equal(few.length, 1);
  assert.deepEqual(hints.privacyHintLine(few[0]), {
    heading: "電話番号らしい文字があります",
    masked: "（●●●-●●●●-●●●●、●●-●●●●-●●●●）",
    spoken: "（伏せ字で2か所）",
  });
  const many = hints.findPrivacyHints(["090-1111-1111 090-2222-2222 03-3333-3333 0120-555-555"]);
  assert.equal(hints.privacyHintLine(many[0]).masked, "（●●●-●●●●-●●●●、●●●-●●●●-●●●●、●●-●●●●-●●●● ほか1件）");
});

test("何も見つからない入力では案内を出さない", () => {
  assert.deepEqual(hints.findPrivacyHints(["", "明日のおやつは持参でお願いします。"]), []);
});

test("上限いっぱいの長い入力でも、例外なく判定を終える", () => {
  assert.deepEqual(hints.findPrivacyHints(["a".repeat(4096), "㏂".repeat(4096)]), []);
  assert.deepEqual(hints.findPrivacyHints(["0-".repeat(2048), "山".repeat(4096)]), []);
});

test("判定は通信も保存もしない", () => {
  const touched = [];
  const names = ["fetch", "XMLHttpRequest", "WebSocket", "localStorage", "sessionStorage", "indexedDB"];
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const name of names) {
    Object.defineProperty(globalThis, name, { configurable: true, get() { touched.push(name); throw new Error(`${name} を使った`); } });
  }
  try {
    hints.findPrivacyHints(["山田様 090-1234-5678 taro@example.com 〒100-0001 港区芝公園4-2-8"]);
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
  assert.deepEqual(touched, []);
});
