import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const clientApp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/client/app");
const JAPANESE_RUN = /[々぀-ヿ㐀-鿿０-ｚ]{5}/u;

export function plainHeadingTexts(source) {
  const texts = [];
  for (const match of source.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gu)) {
    const plain = match[1]
      .replace(/<PhraseText\b[\s\S]*?\/>/gu, " ")
      .replace(/\{[^{}]*\}/gu, " ")
      .replace(/<[^>]*>/gu, " ");
    if (JAPANESE_RUN.test(plain)) texts.push(plain.replace(/\s+/gu, " ").trim());
  }
  return texts;
}

async function tsxFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return tsxFiles(target);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [target] : [];
  }));
  return nested.flat();
}

test("h1 の地の文に日本語5文字以上を書いたものを、複数行や子要素の中でも見つける", () => {
  assert.deepEqual(plainHeadingTexts(`<h1 id="t">\n  メールアドレスを確認\n</h1>`), ["メールアドレスを確認"]);
  assert.deepEqual(plainHeadingTexts(`<h1><span>製作レシピを整える</span></h1>`), ["製作レシピを整える"]);
  assert.deepEqual(plainHeadingTexts(`<h1>{name}さんの記録々を確認</h1>`), ["さんの記録々を確認"]);
  assert.deepEqual(plainHeadingTexts(`<h1>\n  <PhraseText phrases={["製作レシピを", "整える"]} />\n</h1>`), []);
  assert.deepEqual(plainHeadingTexts(`<h1>園の共有</h1><h1>{featureLabel(id)}</h1>`), []);
});

test("アプリの日本語の h1 はすべて PhraseText で文節を区切る", async () => {
  const offenders = [];
  for (const file of await tsxFiles(clientApp)) {
    for (const text of plainHeadingTexts(await readFile(file, "utf8"))) offenders.push(`${path.relative(clientApp, file)}: ${text}`);
  }
  assert.deepEqual(offenders, []);
});
