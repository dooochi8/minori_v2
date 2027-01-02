import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, register } from "node:module";
import test from "node:test";

import { cssRules } from "./helpers/css-rules.mjs";
import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { friendsMood, greetingAt } = await import("../apps/client/dist/types/app/login-friends/friends-mood.js");
const { LoginFriends } = await import("../apps/client/dist/types/app/login-friends/login-friends.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const render = (mood) => renderToStaticMarkup(createElement(LoginFriends, { mood }));

const FRIENDS = ["nashi", "donguri", "kaki", "mame", "ichigo"];
const MIN_FACE_CONTRAST = 3;

test("入力欄にいる間は欄で表情が決まり、断られた表情は入力に戻ったら終える", () => {
  const moods = ["resting", "watching", "hiding", "sending", "delighted", "puzzled"];
  const seen = (attention) => moods.map((mood) => friendsMood(attention, mood));
  assert.deepEqual(seen("none"), moods);
  assert.deepEqual(seen("email"), moods.map(() => "watching"));
  assert.deepEqual(seen("password"), moods.map(() => "hiding"), "パスワードの欄にいる間は、どの状態でも目を閉じる");
  assert.deepEqual(seen("left"), ["resting", "watching", "hiding", "sending", "delighted", "resting"], "打ち直したあとに欄を出ても、断られた表情へ戻らない");
});

test("挨拶は日本時間の4時・11時・18時で切り替わる", () => {
  const at = (time) => greetingAt(new Date(`2027-01-02T${time}+09:00`));
  assert.deepEqual(["03:59", "04:00", "10:59", "11:00", "17:59", "18:00", "00:00"].map((time) => at(`${time}:00`)), ["こんばんは", "おはよう", "おはよう", "こんにちは", "こんにちは", "こんばんは", "こんばんは"]);
});

test("どの表情でも5体がそろい、飾りとして読み上げから外れ、操作できるものを持たない", () => {
  const lines = { resting: "おかえり", watching: "ゆっくりね", hiding: "見てないよ", sending: "まっててね", delighted: "やったね", puzzled: "あれれ？" };
  for (const [mood, line] of Object.entries(lines)) {
    const markup = render(mood);
    assert.match(markup, new RegExp(`^<div class="login-friends" data-mood="${mood}" aria-hidden="true">`, "u"));
    assert.deepEqual([...markup.matchAll(/data-friend="(\w+)"/gu)].map((match) => match[1]), FRIENDS);
    assert.ok(markup.includes(line), `${mood} の吹き出しに「${line}」がない`);
    assert.doesNotMatch(markup, /<(?:a|button|input)\b|tabindex/iu);
  }
});

test("キャラの顔は、体の色の上で light・dark とも 3:1 以上で見える", async () => {
  const { light, darkOverrides } = themeBlocks(await readFile(new URL("../apps/client/app/tokens.css", import.meta.url), "utf8"));
  for (const [name, theme] of [["light", light], ["dark", `${light}\n${darkOverrides}`]]) {
    for (const friend of FRIENDS) {
      const ratio = contrastRatio(tokenValue(theme, "--color-friend-face"), tokenValue(theme, `--color-friend-${friend}`));
      assert.ok(ratio >= MIN_FACE_CONTRAST, `${name}: ${friend} の顔のコントラストが ${ratio.toFixed(2)}`);
    }
  }
});

test("挨拶の交代のキーフレームは、始まりと終わりの両方に見えている状態を書く", async () => {
  const rules = cssRules(await readFile(new URL("../apps/client/app/login-friends/styles.css", import.meta.url), "utf8"));
  const turns = rules.filter((rule) => rule.conditions.some((condition) => condition.includes("login-friends-take-turns")));
  const opaqueAt = turns.filter((rule) => /opacity:\s*1\b/u.test(rule.body)).flatMap((rule) => rule.selectors);
  assert.ok(opaqueAt.includes("0%") && opaqueAt.includes("100%"), `終わりを書かないと、もとが透明な側が現れずに空の吹き出しが挟まる: ${opaqueAt.join("、")}`);
});
