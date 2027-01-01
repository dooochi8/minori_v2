import assert from "node:assert/strict";
import test from "node:test";

import {
  RUN_INPUT_SUMMARY_MAX_LENGTH,
  isRunInputSummary,
  parseRunInputRecord,
  runInputSections,
  runInputSummary,
  runInputView,
} from "../packages/contracts/dist/index.js";

test("入力の見出しは App ごとに、同じ App の実行を見分けられる欄から作る", () => {
  assert.equal(
    runInputSummary("seisaku", { season: "秋", source_materials: "落ち葉、画用紙、のり", target_age: "3〜4歳" }),
    "落ち葉、画用紙、のり / 3〜4歳 / 秋",
  );
  assert.equal(
    runInputSummary("mail", { original_email: "遠足の雨天時の予定を教えてください。", reply_points: "雨天時は園内で過ごす。", tone: "お礼" }),
    "雨天時は園内で過ごす。",
  );
  assert.equal(runInputSummary("nurie", { theme: "うさぎ", target_age: "3〜4歳" }), "うさぎ / 3〜4歳");
  assert.equal(runInputSummary("illust", { content: "砂場で遊ぶ子ども", style: "やわらかい水彩" }), "砂場で遊ぶ子ども / やわらかい水彩");
  assert.equal(runInputSummary("youroku", { grade: "年長", episode: "積み木で長い道を作った。" }), "年長 / 積み木で長い道を作った。");
  assert.equal(
    runInputSummary("geki", { grade: "年中", theme: "おおきなかぶ", children_count: 18, script_length: "短め（5分程度）" }),
    "おおきなかぶ / 年中 / 18人",
  );
  assert.equal(runInputSummary("kotoba", { age: "3歳", situation: "早く靴をはいて！" }), "早く靴をはいて！ / 3歳");
  assert.equal(runInputSummary("kotoba", { situation: "早く靴をはいて！" }), "早く靴をはいて！");
  assert.equal(runInputSummary("otayori", { letter_type: "日々の様子", message: "落ち葉で遊んだ", season: "秋" }), "落ち葉で遊んだ / 日々の様子");
  assert.equal(runInputSummary("denwa", { purpose: "持ち物のお願い", facts: "上着がない", parent_state: "強い口調", avoid: "長い説明" }), "持ち物のお願い", "履歴の見出しに保護者の様子を出さない");
  assert.equal(runInputSummary("hiyari", { occurred_at: "6月12日 10時20分ごろ", place: "園庭", situation: "ぶつかりそうになった", injury: "けがなし", children: "4歳児2人" }), "6月12日 10時20分ごろ / 園庭", "履歴の見出しに、起きたことと子どもの年齢と人数を出さない");
  assert.equal(runInputSummary("asobi", { age: "3歳児", place: "保育室", group_size: "20人", tools: "新聞紙", aim: "落ち着かない子がいる" }), "3歳児 / 保育室 / 20人", "履歴の見出しに、子どもの今の様子を出さない");
  assert.equal(runInputSummary("hattatsu", { age: "4歳児", scene: "片づけの時間に泣く", usual: "積み木が好き", tried: "何度も声をかけた" }), "4歳児", "履歴の見出しに、困っている場面と子どもの様子を出さない");
  assert.equal(runInputSummary("ehon", { looking_for: "雨の日が楽しみになる絵本", age: "3歳児", scene: "午睡の前" }), "雨の日が楽しみになる絵本 / 3歳児");
});

test("入力の見出しは改行を詰め、上限を超えたら末尾を省略記号にする", () => {
  assert.equal(runInputSummary("mail", { reply_points: "  日程OK\n\n資料は　明日送る  " }), "日程OK 資料は 明日送る");
  const long = runInputSummary("mail", { reply_points: "あ".repeat(200) });
  assert.equal([...long].length, RUN_INPUT_SUMMARY_MAX_LENGTH);
  assert.equal(long, `${"あ".repeat(RUN_INPUT_SUMMARY_MAX_LENGTH - 1)}…`);
  const emoji = runInputSummary("illust", { content: "🌻".repeat(200), style: "線画" });
  assert.equal([...emoji].length, RUN_INPUT_SUMMARY_MAX_LENGTH);
  assert.equal(isRunInputSummary(emoji), true);
  const family = "👨‍👩‍👧";
  const families = runInputSummary("illust", { content: family.repeat(40) });
  assert.equal(families, `${family.repeat(15)}…`);
  assert.equal(isRunInputSummary(families), true);
});

test("入力内容の表示は、残っていない・対応していない App・読めない形を区別する", () => {
  assert.deepEqual(runInputView("nurie", { theme: "うさぎ" }), { kind: "sections", sections: [{ field: "theme", label: "テーマ", value: "うさぎ" }] });
  assert.deepEqual(runInputView("nurie", null), { kind: "missing" });
  assert.deepEqual(runInputView("unlimited", { content: "砂場" }), { kind: "unsupported" });
  assert.deepEqual(runInputView("nurie", { unknown_field: "x" }), { kind: "unreadable" });
});

test("入力はオブジェクトだけを受け付け、配列・文字列・null を受け付けない", () => {
  assert.deepEqual(parseRunInputRecord({ theme: "うさぎ" }), { theme: "うさぎ" });
  for (const value of [null, ["うさぎ"], "うさぎ", 1, undefined]) assert.equal(parseRunInputRecord(value), null);
});

test("見出しにできる欄がない入力と知らない App は null にする", () => {
  assert.equal(runInputSummary("mail", { reply_points: "   ", original_email: "本文だけ" }), null);
  assert.equal(runInputSummary("mail", { reply_points: { nested: true } }), null);
  assert.equal(runInputSummary("mail", null), null);
  assert.equal(runInputSummary("mail", ["雨天時は園内で過ごす。"]), null);
  assert.equal(runInputSummary("unlimited", { reply_points: "雨天時は園内で過ごす。" }), null);
  assert.equal(runInputSummary("constructor", { reply_points: "雨天時は園内で過ごす。" }), null);
});

test("入力内容はフォームの順とラベルで並べ、空の任意欄と知らない欄を出さない", () => {
  assert.deepEqual(
    runInputSections("mail", { tone: "お礼", reply_points: "雨天時は園内で過ごす。", original_email: "予定を教えてください。\n田中", secret: "x" }),
    [
      { field: "original_email", label: "受信したメール", value: "予定を教えてください。\n田中" },
      { field: "reply_points", label: "返信で伝える要点", value: "雨天時は園内で過ごす。" },
      { field: "tone", label: "文体・トーン", value: "お礼" },
    ],
  );
  assert.deepEqual(
    runInputSections("geki", { grade: "年中", theme: "おおきなかぶ", children_count: 18, script_length: "短め（5分程度）", notes: "" }),
    [
      { field: "grade", label: "学年", value: "年中" },
      { field: "children_count", label: "子どもの人数", value: "18人" },
      { field: "script_length", label: "台本の長さ", value: "短め（5分程度）" },
      { field: "theme", label: "物語のテーマ", value: "おおきなかぶ" },
    ],
  );
  assert.deepEqual(runInputSections("youroku", { grade: "年長", episode: "道を作った。", prior_record: "昨年は一人で遊んでいた。" }).map((section) => section.label), ["学年", "今年のエピソード", "前年度記録"]);
  assert.deepEqual(runInputSections("seisaku", { season: "秋", source_materials: "落ち葉", target_age: "3〜4歳" }).map((section) => section.label), ["素材", "対象年齢", "季節"]);
  assert.deepEqual(runInputSections("nurie", { theme: "うさぎ", target_age: "3〜4歳" }).map((section) => section.label), ["テーマ", "対象年齢"]);
  assert.deepEqual(runInputSections("illust", { content: "砂場", style: "水彩" }).map((section) => section.label), ["内容", "画風"]);
  assert.deepEqual(runInputSections("kotoba", { age: "3歳", situation: "早く靴をはいて！" }).map((section) => section.label), ["言いたくなった言葉や困っている状況", "年齢"]);
  assert.deepEqual(
    runInputSections("otayori", { belongings: "水筒", place: "公園", date_time: "10月16日", season: "秋", audience: "クラス", message: "遠足", letter_type: "行事・事務の案内" }).map((section) => section.label),
    ["種類", "伝えたいこと", "宛先", "月や季節", "日時", "場所", "持ち物"],
  );
  assert.deepEqual(runInputSections("otayori", { letter_type: "日々の様子", message: "落ち葉で遊んだ" }).map((section) => section.label), ["種類", "伝えたいこと"]);
  assert.deepEqual(runInputSections("denwa", { avoid: "長い説明", parent_state: "忙しい", facts: "上着がない", purpose: "持ち物のお願い" }).map((section) => section.label), ["電話の用件", "伝える事実", "保護者の様子", "避けたいこと"]);
  assert.deepEqual(runInputSections("hiyari", { response: "声をかけた", children: "4歳児2人", injury: "けがなし", situation: "ぶつかりそうになった", place: "園庭", occurred_at: "6月12日" }).map((section) => section.label), ["起きた日時", "起きた場所", "何が起きそうだったか、そのときの状況", "けがの有無", "子どもの年齢と人数", "その場でしたこと"]);
  assert.deepEqual(runInputSections("asobi", { aim: "発散したい", tools: "新聞紙", group_size: "20人", place: "保育室", age: "3歳児" }).map((section) => section.label), ["年齢", "場所", "人数", "使える道具", "ねらいや今の様子"]);
  assert.deepEqual(runInputSections("hattatsu", { tried: "声をかけた", usual: "積み木が好き", scene: "泣く", age: "4歳児" }).map((section) => section.label), ["年齢", "困っている場面", "ふだんの様子", "これまでに試したこと"]);
  assert.deepEqual(runInputSections("ehon", { scene: "午睡の前", age: "3歳児", looking_for: "雨の日の絵本" }).map((section) => section.label), ["どんな絵本を探しているか", "年齢", "使う場面"]);
  assert.deepEqual(runInputSections("unlimited", { content: "砂場" }), []);
  assert.deepEqual(runInputSections("mail", "予定を教えてください。"), []);
});

test("見出しの検査は空文字と上限超えを拒否する", () => {
  assert.equal(isRunInputSummary("うさぎ / 3〜4歳"), true);
  assert.equal(isRunInputSummary(""), false);
  assert.equal(isRunInputSummary("あ".repeat(RUN_INPUT_SUMMARY_MAX_LENGTH + 1)), false);
  assert.equal(isRunInputSummary(null), false);
  assert.equal(isRunInputSummary(42), false);
});
