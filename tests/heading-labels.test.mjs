import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const clientRoot = fileURLToPath(new URL("../apps/client/app/", import.meta.url));
const labelElement = /<p\b[^>]*\bclassName=(?:"[^"]*|\{[^}]*)\b(?:eyebrow|step-label)\b[^>]*>([\s\S]*?)<\/p>/gu;
const jsxExpression = /\{[^}]*\}/gu;
const stringLiteral = /"([^"]*)"|'([^']*)'|`([^`]*)`/gu;

function labelTexts(source) {
  return [...source.matchAll(labelElement)].map(([, inner]) => {
    const literals = [...inner.matchAll(jsxExpression)].flatMap(([expression]) =>
      [...expression.matchAll(stringLiteral)].map((literal) => literal.slice(1).find((part) => part !== undefined)),
    );
    return [inner.replace(jsxExpression, " ").trim(), ...literals].join(" ").trim();
  });
}

function latinLabels(source) {
  return labelTexts(source).filter((text) => /[A-Za-z]/u.test(text));
}

const bareExpression = /^\{\s*[A-Za-z_$][\w$.]*\s*\}$/u;
const labelProp = /\b(?:eyebrow|stepLabel)=/gu;

function opaqueLabels(source) {
  return [...source.matchAll(labelElement)].map(([, inner]) => inner.trim()).filter((inner) => bareExpression.test(inner));
}

function labelProps(source) {
  return [...source.matchAll(labelProp)].map(([prop]) => prop);
}

async function tsxFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return tsxFiles(path);
      return entry.name.endsWith(".tsx") ? [path] : [];
    }),
  );
  return nested.flat();
}

test("小見出しの検出は三項式・クラス併記・属性順・改行の英字も拾う", () => {
  const badExamples = [
    '<p className="step-label">{kind === "a" ? "COMING SOON" : "NOT FOUND"}</p>',
    '<p className="step-label muted">SIGNED IN</p>',
    '<p id="x" className="eyebrow">WELCOME BACK</p>',
    '<p\n  className="eyebrow"\n>\n  MINORI WORKSPACE\n</p>',
    "<p className={`step-label`}>USAGE</p>",
  ];
  for (const source of badExamples) assert.equal(latinLabels(source).length, 1, source);
  assert.deepEqual(latinLabels('<p className="step-label">{CONSENT_DOCUMENTS[kind].version} 版</p>'), []);
});

test("変数や prop を通した小見出しは中身を確かめられないので拾う", () => {
  assert.deepEqual(opaqueLabels('<p className="eyebrow">{eyebrow}</p>'), ["{eyebrow}"]);
  assert.deepEqual(opaqueLabels('<p className="step-label">{copy.label}</p>'), ["{copy.label}"]);
  assert.deepEqual(opaqueLabels('<p className="step-label">{CONSENT_DOCUMENTS[kind].version} 版</p>'), []);
  assert.deepEqual(opaqueLabels('<p className="eyebrow">ログイン中</p>'), []);
  assert.deepEqual(labelProps('<ComposeHeading eyebrow="MAIL REPLY" title={["メール"]} />'), ["eyebrow="]);
  assert.deepEqual(labelProps('<Card stepLabel={label} />'), ["stepLabel="]);
  assert.deepEqual(labelProps('<p className="eyebrow">画像</p>'), []);
});

test("見出しの上の小見出しに英字を使わない", async () => {
  const offenders = [];
  const allTexts = [];
  for (const file of await tsxFiles(clientRoot)) {
    const source = await readFile(file, "utf8");
    allTexts.push(...labelTexts(source));
    for (const text of latinLabels(source)) offenders.push(`${relative(clientRoot, file)}: ${text}`);
    for (const inner of opaqueLabels(source)) offenders.push(`${relative(clientRoot, file)}: 中身を確かめられない小見出し ${inner}`);
    for (const prop of labelProps(source)) offenders.push(`${relative(clientRoot, file)}: 小見出しを渡す prop ${prop}`);
  }
  assert.deepEqual(offenders, []);
  for (const expected of ["ログイン中", "対象の園", "同意待ち"]) assert.ok(allTexts.includes(expected), expected);
});
