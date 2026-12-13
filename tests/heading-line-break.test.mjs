import assert from "node:assert/strict";
import test from "node:test";

import { lineBreakProblems } from "../.agents/skills/verify/scenarios/heading-line-break.mjs";

test("見出しの行が1文字だけになる折り返しと、行頭の長音・小書きかな・句読点を問題にする", () => {
  assert.deepEqual(lineBreakProblems([["おかえりなさ", "い。"]]), ["「おかえりなさ／い。」: 1文字だけの行「い。」"]);
  assert.deepEqual(lineBreakProblems([["プライバシーポリシ", "ー"]]), [
    "「プライバシーポリシ／ー」: 1文字だけの行「ー」",
    "「プライバシーポリシ／ー」: 行頭に「ー」",
  ]);
  assert.deepEqual(lineBreakProblems([["きょうは", "ょい日"]]), ["「きょうは／ょい日」: 行頭に「ょ」"]);
  assert.deepEqual(lineBreakProblems([["毎日の", "ことばを", "、安心"]]), ["「毎日の／ことばを／、安心」: 行頭に「、」"]);
});

test("文節で折れた見出しと1行の見出しは問題にしない", () => {
  assert.deepEqual(lineBreakProblems([
    ["ことばを", "育てる場所へ、", "おかえりなさい。"],
    ["メールアドレスを", "確認"],
    ["設"],
    [],
  ]), []);
});

test("サロゲートペアの文字も1文字として数える", () => {
  assert.deepEqual(lineBreakProblems([["𠮷野家の", "𠮷"]]), ["「𠮷野家の／𠮷」: 1文字だけの行「𠮷」"]);
});
