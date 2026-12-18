import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const LIMITS = Object.freeze({
  名前: Object.freeze({ unit: "文字", max: 30, min: 2 }),
  サブタイトル: Object.freeze({ unit: "文字", max: 30, min: 1 }),
  キーワード: Object.freeze({ unit: "バイト", max: 100, min: 1 }),
  プロモーションテキスト: Object.freeze({ unit: "文字", max: 170, min: 1 }),
});
const DESCRIPTION_MAX = 4000;
const KEYWORD_MIN_CHARACTERS = 3;

const characters = (text) => [...text].length;
const bytes = (text) => Buffer.byteLength(text, "utf8");

async function listing() {
  return readFile(new URL("../docs/app-store-listing.md", import.meta.url), "utf8");
}

function section(markdown, heading) {
  const start = markdown.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `見出し ${heading} がない`);
  const rest = markdown.slice(start + heading.length + 2);
  const level = heading.match(/^#+/u)[0];
  const next = rest.search(new RegExp(`\\n#{1,${level.length}} `, "u"));
  return next === -1 ? rest : rest.slice(0, next);
}

function candidateRows(markdown) {
  return section(markdown, "## 掲載文（案）")
    .split("\n")
    .map((line) => /^\| (名前|サブタイトル|キーワード|プロモーションテキスト) \| (.+) \| (\d+)(文字|バイト) \|$/u.exec(line))
    .filter((match) => match !== null)
    .map(([, field, text, length, unit]) => ({ field, text, length: Number(length), unit }));
}

test("掲載文の案は App Store Connect の上限に収まり、表の長さの列が実際の長さと合う", async () => {
  const rows = candidateRows(await listing());
  for (const field of Object.keys(LIMITS)) assert.ok(rows.some((row) => row.field === field), `${field} の案がない`);
  for (const row of rows) {
    const limit = LIMITS[row.field];
    const measured = limit.unit === "バイト" ? bytes(row.text) : characters(row.text);
    assert.equal(row.unit, limit.unit, `${row.field} は${limit.unit}で数える: ${row.text}`);
    assert.equal(row.length, measured, `${row.field}「${row.text}」の長さの列は ${measured}${limit.unit}`);
    assert.ok(measured >= limit.min && measured <= limit.max, `${row.field}「${row.text}」は ${limit.min}〜${limit.max}${limit.unit}: ${measured}`);
  }
});

test("キーワードの案は各語が3文字以上で重ならず、App 名を含まない", async () => {
  const rows = candidateRows(await listing());
  const names = rows.filter((row) => row.field === "名前").map((row) => row.text.split(" ")[0].toLowerCase());
  for (const row of rows.filter((candidate) => candidate.field === "キーワード")) {
    assert.doesNotMatch(row.text, /[、\s]/u, `キーワードは半角カンマで区切り、空白を入れない: ${row.text}`);
    const words = row.text.split(",");
    assert.equal(new Set(words).size, words.length, `キーワードが重なっている: ${row.text}`);
    for (const word of words) {
      assert.ok(characters(word) >= KEYWORD_MIN_CHARACTERS, `キーワード「${word}」は${KEYWORD_MIN_CHARACTERS}文字以上にする`);
      assert.ok(!names.includes(word.toLowerCase()), `App 名「${word}」はキーワードに入れない`);
    }
  }
});

test("説明文の案は4000文字以内", async () => {
  const markdown = await listing();
  for (const heading of ["### 説明文（案A：機能を並べる）", "### 説明文（案B：短く）"]) {
    const body = section(markdown, heading)
      .split("\n")
      .filter((line) => line.startsWith(">"))
      .map((line) => line.replace(/^> ?/u, ""))
      .join("\n")
      .trim();
    assert.ok(characters(body) > 0, `${heading} の本文がない`);
    assert.ok(characters(body) <= DESCRIPTION_MAX, `${heading} は ${DESCRIPTION_MAX} 文字以内: ${characters(body)}`);
  }
});
