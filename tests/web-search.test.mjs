import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import {
  DEFAULT_SEARCH_MODE, SEARCH_MODES, WEB_SOURCE_URL_MAX_LENGTH, decodeSearchedOutput, encodeSearchedOutput, isUtcTimestamp, parseWebSources, readSearchedDraft, webSourceUrl,
} from "../packages/contracts/dist/index.js";

const RETRIEVED_AT = "2026-12-30T00:15:00.000Z";
const source = (url, extra = {}) => ({ url, title: "絵本の紹介", retrieved_at: RETRIEVED_AT, cited_texts: [], ...extra });
const reader = {
  parseOutput: (output) => (output === "" ? { kind: "empty" } : output.startsWith("[") ? { kind: "draft", draft: JSON.parse(output) } : { kind: "schema_invalid" }),
  confirmCited: (draft, sourceOf) => {
    const sources = draft.map(sourceOf);
    return sources.includes(null) ? null : sources.map(({ url }) => url);
  },
};
const read = (urls, sources) => readSearchedDraft({ output: JSON.stringify(urls), sources }, reader).kind;

test("T-SEARCH-01 検索の3つのモードの初期値は自動", () => {
  assert.deepEqual([SEARCH_MODES, DEFAULT_SEARCH_MODE], [["auto", "on", "off"], "auto"]);
});

test("T-SEARCH-01 出典にできるのは、ログイン情報を含まない http と https の URL だけ", () => {
  assert.equal(webSourceUrl("https://Example.com"), "https://example.com/");
  assert.equal(webSourceUrl("http://example.com/絵本"), "http://example.com/%E7%B5%B5%E6%9C%AC");
  const longest = `https://example.com/${"a".repeat(WEB_SOURCE_URL_MAX_LENGTH - 20)}`;
  assert.equal(webSourceUrl(longest), longest);
  for (const value of [`${longest}a`, "javascript:alert(1)", "data:text/html,x", "ftp://example.com/", "//example.com", "example.com", "", null, 1, "https://user:pass@example.com/", "https://user@example.com/"]) {
    assert.equal(webSourceUrl(value), null, String(value).slice(0, 40));
  }
});

test("T-SEARCH-01 形の違う出典、同じ URL の重なり、余分な項目を1つでも含む一覧は、全体を読まない", () => {
  const valid = [source("https://a.example/", { cited_texts: ["引用"] }), source("https://b.example/")];
  assert.deepEqual(parseWebSources(valid), valid);
  assert.deepEqual(parseWebSources([]), []);
  for (const broken of [
    null, {}, [null], [source("https://a.example")], [source("javascript:alert(1)")], [source("https://a.example/", { title: " " })], [source("https://a.example/", { title: 1 })],
    [source("https://a.example/", { retrieved_at: "2026-12-30" })], [source("https://a.example/", { retrieved_at: "2026-13-30T00:00:00.000Z" })], [source("https://a.example/", { cited_texts: [1] })],
    [source("https://a.example/", { cited_texts: "引用" })], [source("https://a.example/", { extra: 1 })], [source("https://a.example/"), source("https://a.example/")],
  ]) assert.equal(parseWebSources(broken), null, JSON.stringify(broken));
});

test("暦にない日時は、例外を出さずに日時でないと判定する", () => {
  assert.deepEqual(["2026-12-30T00:00:00.000Z", "2026-13-01T00:00:00.000Z", "2026-02-30T00:00:00.000Z", "2026-12-30T25:00:00.000Z"].map(isUtcTimestamp), [true, false, false, false]);
});

test("T-SEARCH-01 保存した検索結果にない URL を出典に含む下書きは、出典なしとして止める", () => {
  const sources = [source("https://a.example/book?id=1"), source("https://b.example/")];
  assert.deepEqual(readSearchedDraft({ output: '["https://a.example/book?id=1"]', sources }, reader), { kind: "draft", draft: ["https://a.example/book?id=1"], sources });
  for (const written of ["https://b.example", "https:b.example/", "https:/b.example", "https:\\\\b.example/", "https://b.exa\nmple/", "https://ｂ.example/"]) {
    assert.deepEqual(readSearchedDraft({ output: JSON.stringify([written]), sources }, reader), { kind: "draft", draft: ["https://b.example/"], sources }, `${written} は、保存した URL に置き換えて出す`);
  }
  assert.equal(read([], sources), "draft");
  assert.equal(read([], null), "draft");
  for (const urls of [["https://a.example/book?id=2"], ["https://a.example/book?id=1", "https://made-up.example/"], ["http://b.example/"], ["書名だけ"]]) assert.equal(read(urls, sources), "missing_citation", urls.join());
  assert.equal(read(["https://b.example/"], null), "missing_citation");
  assert.equal(read(["https://b.example/"], []), "missing_citation");
  assert.deepEqual([readSearchedDraft({ output: "", sources }, reader), readSearchedDraft({ output: "x", sources }, reader)], [{ kind: "empty" }, { kind: "schema_invalid" }]);
});

test("T-SEARCH-01 保存した中身は、検索しなかった場合も含めて同じ形で読み戻せ、壊れた中身は読まない", () => {
  for (const sources of [null, [], [source("https://a.example/", { cited_texts: ["引用"] })]]) assert.deepEqual(decodeSearchedOutput(encodeSearchedOutput({ output: "{}", sources })), { output: "{}", sources });
  for (const broken of ["", "{", "null", "[]", "{}", '{"output":"{}"}', '{"output":{},"sources":null}', '{"output":"{}","sources":{}}', '{"output":"{}","sources":[{}]}', '{"output":"{}","sources":null,"extra":1}']) {
    assert.equal(decodeSearchedOutput(broken), null, broken);
  }
});

test("T-SEARCH-01 どんな検索結果と出典の組でも、表示できる下書きの出典は必ず保存した一覧にある", () => {
  const url = fc.oneof(fc.webUrl({ withQueryParameters: true }), fc.string(), fc.constantFrom("javascript:alert(1)", "https://a.example", "https://a.example/"));
  const reached = new Set();
  fc.assert(fc.property(fc.array(url, { maxLength: 4 }), fc.array(url, { maxLength: 2 }), fc.boolean(), (found, invented, searched) => {
    const urls = [...new Set(found.map(webSourceUrl).filter((value) => value !== null))];
    const content = encodeSearchedOutput({ output: JSON.stringify([...found, ...invented]), sources: searched ? urls.map((value) => source(value)) : null });
    const stored = decodeSearchedOutput(content);
    assert.notEqual(stored, null);
    const result = readSearchedDraft(stored, reader);
    reached.add(result.kind);
    const saved = new Set(stored.sources?.map((entry) => entry.url));
    const everyCitedIsSaved = [...found, ...invented].every((value) => saved.has(webSourceUrl(value)));
    assert.equal(result.kind, everyCitedIsSaved ? "draft" : "missing_citation");
  }), fuzzOptions({ numRuns: 300 }));
  assert.deepEqual([...reached].sort(), ["draft", "missing_citation"]);
});
