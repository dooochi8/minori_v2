import assert from "node:assert/strict";
import test from "node:test";
import { changedArms, listDecisions } from "../scripts/branch-decisions.mjs";

const describe = (text, fileName = "sample.ts") => listDecisions(text, fileName).map(({ kind, arms }) => [kind, ...arms.map(({ line, label }) => `${line} ${label}`)]);
const selected = (text, ...lines) => changedArms(listDecisions(text, "sample.tsx"), (line) => lines.includes(line)).map(({ arm }) => `${arm.line} ${arm.label}`);

test("分岐の種類ごとに、実行されうる行き先を1つずつ数える", () => {
  const cases = [
    ["if (a) b();", [["if", "1 if の条件が真のとき", "1 if の条件が偽のとき（else なし）"]]],
    ["if (a) b();\nelse c();", [["if", "1 if の条件が真のとき", "2 else"]]],
    ["const x = a ? 1 : 2;", [["?:", "1 ?: の条件が真のとき", "1 ?: の条件が偽のとき"]]],
    ["a && b;", [["&&", "1 && が 1 番目の項で決まるとき", "1 && の最後の項を調べるとき"]]],
    ["a || (b || c);", [["||", "1 || が 1 番目の項で決まるとき", "1 || の最後の項を調べるとき"], ["||", "1 || が 1 番目の項で決まるとき", "1 || の最後の項を調べるとき"]]],
    ["(a ?? b)! ?? c;", [["??", "1 ?? が 1 番目の項で決まるとき", "1 ?? が 2 番目の項で決まるとき", "1 ?? の最後の項を調べるとき"]]],
    ["a ??= b;\na ||= b;\na &&= b;", []],
    ["switch (a) {\n  case 1:\n  case 2:\n    b();\n    break;\n  default:\n    c();\n}", [["case", "3 case 2"], ["case", "6 default"]]],
    ["try { a(); } catch { b(); }", [["catch", "1 catch"]]],
    ["for (const x of a) b();\nwhile (a) b();\nfor (;;) b();\nfor (const k in a) b();", [["loop", "1 くり返しの本体"], ["loop", "2 くり返しの本体"], ["loop", "3 くり返しの本体"], ["loop", "4 くり返しの本体"]]],
    ["do { a(); } while (b);", []],
    ["function f() {}\nconst g = () => 1;\nconst o = { h: () => 1, i() {} };\nlist.map((x) => x);", [["function", "1 関数 f"], ["function", "2 関数 g"], ["function", "3 関数 h"], ["function", "3 関数 i"], ["function", "4 名前のない関数"]]],
  ];
  for (const [text, expected] of cases) assert.deepEqual(describe(text), expected, text);
});

test("型だけの記述・本体のない宣言・コンパイルされた enum の包みは数えない", () => {
  assert.deepEqual(describe("type A<T> = T extends string ? 1 : 2;\ninterface B { f(): void }\nfunction f(a: string): void;\ndeclare function g(): void;"), []);
  assert.deepEqual(describe("var Kind;\n(function (Kind) {\n  Kind[Kind[\"a\"] = 0] = \"a\";\n})(Kind || (Kind = {}));", "sample.js"), []);
  assert.deepEqual(describe("run(function () {}, other || (kind = {}));", "sample.js").map(([kind]) => kind), ["function", "||"]);
});

test("条件の行が変わればすべての行き先を、中身の行だけが変わればその行き先だけを選ぶ", () => {
  const text = "if (a\n  && b) {\n  c();\n} else {\n  d();\n}\ne();\n";
  assert.deepEqual(selected(text, 3), ["2 if の条件が真のとき"]);
  assert.deepEqual(selected(text, 5), ["4 else"]);
  assert.deepEqual(selected(text, 7), []);
  assert.deepEqual(selected(text, 1), ["2 if の条件が真のとき", "4 else", "1 && が 1 番目の項で決まるとき", "2 && の最後の項を調べるとき"]);
});

test("関数の中の変更は、それを直接囲む行き先だけを選び、外側の関数や別の分岐を巻き込まない", () => {
  const text = "function outer() {\n  before();\n  if (a) {\n    inner();\n  }\n  list.map(() => {\n    deep();\n  });\n}\n";
  assert.deepEqual(selected(text, 2), ["1 関数 outer"]);
  assert.deepEqual(selected(text, 4), ["3 if の条件が真のとき"]);
  assert.deepEqual(selected(text, 7), ["6 名前のない関数"]);
});

test("JSX の属性と文字だけの行の変更は、その要素を描く行き先を選ぶ", () => {
  const text = "const V = ({ open }) => (\n  <div>\n    {open ? (\n      <p\n        id=\"x\"\n      >\n        こんにちは\n      </p>\n    ) : null}\n  </div>\n);\n";
  assert.deepEqual(selected(text, 5), ["3 ?: の条件が真のとき"]);
  assert.deepEqual(selected(text, 7), ["3 ?: の条件が真のとき"]);
  assert.deepEqual(selected(text, 2), ["1 関数 V"]);
});

test("早く抜ける if のあとの文は、抜けなかった側のものと数える", () => {
  const text = "function f() {\n  if (a) return;\n  b();\n  if (c) { d(); throw e; } else g();\n  h();\n  if (i) j();\n  k();\n}\nif (l) {\n}\nm();\n";
  assert.deepEqual(selected(text, 3), ["2 if の条件が偽のとき（else なし）"]);
  assert.deepEqual(selected(text, 5), ["4 else"]);
  assert.deepEqual(selected(text, 7), ["4 else"]);
  assert.deepEqual(selected(text, 11), []);
  assert.deepEqual(selected("function f() {\n  if (a) {\n    b();\n  } else {\n    return;\n  }\n  c();\n}\n", 7), ["2 if の条件が真のとき"]);
  assert.deepEqual(selected("for (const a of b) {\n  if (c) continue;\n  d();\n}\nswitch (e) {\n  case 1:\n    if (f) break;\n    g();\n}\n", 3, 8), ["2 if の条件が偽のとき（else なし）", "7 if の条件が偽のとき（else なし）"]);
});

test("どの種類の分岐でも、中身だけの変更はその行き先を、何行かにわたる見出しの2行目の変更は全部の行き先を選ぶ", () => {
  const cases = [
    ["a\n  || b\n  || c(\n    1\n  );", { body: 4, header: 2 }, ["3 || の最後の項を調べるとき"], ["1 || が 1 番目の項で決まるとき", "2 || が 2 番目の項で決まるとき", "3 || の最後の項を調べるとき"]],
    ["(a\n  && b)\n  ? c(\n    1\n  )\n  : d;", { body: 4, header: 2 }, ["3 ?: の条件が真のとき"], ["3 ?: の条件が真のとき", "6 ?: の条件が偽のとき", "1 && が 1 番目の項で決まるとき", "2 && の最後の項を調べるとき"]],
    ["a\n  ? b\n  : c(\n    1\n  );", { body: 4, header: 1 }, ["3 ?: の条件が偽のとき"], ["2 ?: の条件が真のとき", "3 ?: の条件が偽のとき"]],
    ["switch (a) {\n  case b(\n    1\n  ):\n    c();\n}", { body: 5, header: 3 }, ["2 case b(\n    1\n  )"], ["2 case b(\n    1\n  )"]],
    ["try {\n  a();\n} catch (\n  error\n) {\n  b();\n}", { body: 6, header: 4 }, ["3 catch"], ["3 catch"]],
    ["for (const a\n  of b) {\n  c();\n}", { body: 3, header: 2 }, ["1 くり返しの本体"], ["1 くり返しの本体"]],
  ];
  for (const [text, { body, header }, inBody, inHeader] of cases) {
    assert.deepEqual(selected(text, body), inBody, text);
    assert.deepEqual(selected(text, header), inHeader, text);
  }
});
