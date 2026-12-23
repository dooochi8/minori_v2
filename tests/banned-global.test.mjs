import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { check, harnessScope, loadRules, ruleProblems, run, uncoveredFiles } from "../scripts/banned-global.mjs";
import { globalFunctionForms, memberForms, memberWriteForms, moduleExportForms } from "./helpers/equivalent-forms.mjs";

const root = path.resolve(import.meta.dirname, "..");
const rules = loadRules(root);
const scope = harnessScope(root);
const CLIENT = { project: "apps/client", directory: "apps/client/app/banned-global-probe", extension: "tsx" };
const API = { project: "apps/api", directory: "apps/api/src/banned-global-probe", extension: "ts" };
const PACKAGE = { project: "packages/features", directory: "packages/features/src/banned-global-probe", extension: "ts" };

const CASES = {
  "raw-fetch": {
    at: CLIENT,
    preamble: "declare const url: string; declare const options: { request?: typeof fetch };",
    bad: {
      ...globalFunctionForms("fetch", { args: "url" }),
      再宣言: "declare function fetch(input: string): Promise<Response>; fetch(url);",
      関数の戻り値: "const pick = () => fetch; pick()(url);",
      オブジェクトに入れる: "const api = { fetch }; api.fetch(url);",
      オブジェクトの値: "const api = { send: fetch }; api.send(url);",
      オブジェクトの分割代入: "const { send } = { send: fetch }; send(url);",
      "window.fetch の別名": "const send = window.fetch; send(url);",
      "大域の別名": "const scope = globalThis; scope.fetch(url);",
      タグ付きテンプレート: "fetch`${url}`;",
      条件式: "const send = url ? fetch : fetch; send(url);",
      "?? の左": "const send = fetch ?? options.request; send(url);",
      代入式: "let send; (send = fetch)(url);",
    },
    good: {
      postAuth: 'declare function postAuth(endpoint: string, body: object): Promise<Response>; await postAuth("sign-out", {});',
      注入の既定値: "export function fetchGardens(request: typeof fetch = fetch) { return request(url); }",
      引数に渡す: "declare function restoreSession(request: typeof fetch): void; restoreSession(fetch);",
      注入の後回し: "const request = options.request ?? fetch; request(url);",
      独自の名前: "declare function refetch(): Promise<void>; await refetch();",
      同名の局所関数: "function fetch(input: string) { return input; } fetch(url);",
      独自のメソッド: "class Loader { #fetch(input: string) { return input; } load() { return this.#fetch(url); } }",
      別の物の同名メソッド: "declare const state: { self: { fetch(input: string): void } }; state.self.fetch(url);",
      型だけ: "type Request = typeof fetch; export const request: Request | undefined = undefined;",
      文字列: 'export const label = "fetch(url) は使わない";',
      呼ばない別名: "export const hooks = { request: fetch };",
      呼ばない_bind: "export const bound = fetch.bind(window);",
      typeof: 'export const supported = typeof fetch === "function";',
    },
  },
  "raw-clock": {
    at: API,
    preamble: "declare const value: string; declare const options: { now?: () => number };",
    bad: {
      ...memberForms("Date", "now", { args: "" }),
      "globalThis.Date.now": "globalThis.Date.now();",
      "new Date()": "new Date().toISOString();",
      "new Date": "const at = new Date;",
      "Date()": "String(Date());",
      "new globalThis.Date()": "new globalThis.Date();",
      "別名の new": "const Clock = Date; new Clock();",
      "括弧の new": "new (Date)();",
      "(0,x) の new": "new (0, Date)();",
      "Reflect.construct": "Reflect.construct(Date, []);",
      "Reflect.construct の引数なし": "Reflect.construct(Date, [] as []);",
      "Reflect.apply の Date()": "Reflect.apply(Date, undefined, []);",
      "Date.call": "Date.call(undefined);",
      "Date.bind": "Date.bind(undefined)();",
      分割代入の型注釈: "const { now }: DateConstructor = Date; now();",
      注入の既定値: "export function stamp(now: () => number = Date.now) { return now(); }",
      再宣言: "declare const Date: DateConstructor; Date.now();",
    },
    good: {
      注入口: "const now = options.now?.() ?? 0;",
      解析: "new Date(value).toISOString();",
      数値から: "new Date(0).getTime();",
      Date_parse: "Date.parse(value);",
      Date_UTC: "Date.UTC(2026, 0, 1);",
      instanceof: "export const isDate = (input: unknown) => input instanceof Date;",
      "Reflect.construct の引数あり": "Reflect.construct(Date, [value]);",
      別物のnow: "declare const DateTime: { now(): number }; DateTime.now();",
      型だけ: "type Clock = DateConstructor['now']; export const clock: Clock | undefined = undefined;",
      単調時計: "performance.now();",
    },
  },
  "raw-random": {
    at: API,
    bad: { ...memberForms("Math", "random", { args: "" }), 注入の既定値: "export function pick(random: () => number = Math.random) { return random(); }" },
    good: {
      UUID: "crypto.randomUUID();",
      getRandomValues: "crypto.getRandomValues(new Uint32Array(1));",
      Math_max: "Math.max(1, 2);",
      別の分割代入: "const { max, min } = Math; max(min(1, 2), 3);",
      別物のrandom: "declare const rng: { random(): number }; rng.random();",
    },
  },
  "raw-timer": {
    at: CLIENT,
    preamble: "declare const tick: () => void;",
    bad: {
      ...globalFunctionForms("setTimeout", { args: "tick, 100" }),
      setInterval: "setInterval(tick, 100);",
      requestAnimationFrame: "requestAnimationFrame(tick);",
      "window.requestIdleCallback": "window.requestIdleCallback(tick);",
      引数に渡す: "declare function schedule(run: typeof setTimeout): void; schedule(setTimeout);",
    },
    good: {
      clearTimeout: "declare const handle: number; clearTimeout(handle);",
      "独自の scheduler": "declare const scheduler: { after(ms: number, run: () => void): void }; scheduler.after(100, tick);",
      同名の局所関数: "function setTimeout(run: () => void) { run(); } setTimeout(tick);",
    },
  },
  "raw-effect": {
    at: CLIENT,
    bad: {
      ...moduleExportForms("react", "useEffect", { args: "() => {}, []", defaultExport: true }),
      useLayoutEffect: 'import { useLayoutEffect } from "react"; useLayoutEffect(() => {}, []);',
      useInsertionEffect: 'import { useInsertionEffect } from "react"; useInsertionEffect(() => {}, []);',
      "React.useEffect": 'import * as React from "react"; React.useEffect(() => {}, []);',
    },
    good: {
      useMemo: 'import { useMemo } from "react"; useMemo(() => 1, []);',
      同名の局所関数: "function useEffect(run: () => void) { run(); } useEffect(() => {});",
      型だけ: 'import type { EffectCallback } from "react"; export const effect: EffectCallback | undefined = undefined;',
    },
  },
  "raw-use-blocker": {
    at: CLIENT,
    bad: {
      ...moduleExportForms("react-router", "useBlocker", { args: "() => true" }),
      unstable_usePrompt: 'import { unstable_usePrompt } from "react-router"; unstable_usePrompt({ message: "x", when: true });',
    },
    good: {
      useNavigate: 'import { useNavigate, type BlockerFunction } from "react-router"; useNavigate(); export const block: BlockerFunction | undefined = undefined;',
      同名の局所関数: "function useBlocker() { return 1; } useBlocker();",
      似た名前: "declare function useBlockerState(): void; useBlockerState();",
    },
  },
  "raw-web-storage": {
    at: CLIENT,
    bad: {
      ...globalFunctionForms("localStorage", { callable: false, consume: (expression) => `${expression}.getItem("key")` }),
      sessionStorage: 'sessionStorage.setItem("key", "value");',
      "window.sessionStorage": 'window.sessionStorage.getItem("key");',
      引数に渡す: "declare function keep(store: Storage): void; keep(localStorage);",
    },
    good: {
      webStorage: 'declare function webStorage(kind: "local" | "session"): Storage; webStorage("session").getItem("key");',
      型だけ: 'type Store = Pick<Storage, "getItem" | "setItem">; export const store: Store | undefined = undefined;',
      文字列: 'export const notice = "localStorage には残しません";',
    },
  },
  "raw-inner-html": {
    at: CLIENT,
    preamble: 'import { createElement } from "react"; declare const el: HTMLElement; declare const frame: HTMLIFrameElement; declare const range: Range; declare const markup: string;',
    bad: {
      ...memberWriteForms("el", "innerHTML"),
      outerHTML: "el.outerHTML = markup;",
      srcdoc: "frame.srcdoc = markup;",
      ...Object.fromEntries(Object.entries(memberForms("el", "insertAdjacentHTML", { args: '"beforeend", markup', global: false })).map(([name, code]) => [`insertAdjacentHTML の${name}`, code])),
      "document.write": "document.write(markup);",
      "document.write の別名": "const write = document.write; write.call(document, markup);",
      createContextualFragment: "range.createContextualFragment(markup);",
      setHTMLUnsafe: "el.setHTMLUnsafe(markup);",
      JSX: "export const View = () => <div dangerouslySetInnerHTML={{ __html: markup }} />;",
      JSX_の展開: "export const View = () => <div {...{ dangerouslySetInnerHTML: { __html: markup } }} />;",
      createElement: 'createElement("div", { dangerouslySetInnerHTML: { __html: markup } });',
      srcDoc: "export const View = () => <iframe title=\"x\" srcDoc={markup} />;",
    },
    good: {
      子要素: "export const View = () => <div>{markup}</div>;",
      読むだけ: "export const same = el.innerHTML === markup;",
      読むだけの分割代入: "const { innerHTML } = el; export const length = innerHTML.length;",
      textContent: "el.textContent = markup;",
      別物のwrite: 'declare const writer: WritableStreamDefaultWriter<string>; await writer.write("x");',
    },
  },
  "raw-process-env": {
    at: API,
    bad: {
      "process.env": "export const origin = process.env.APP_ORIGIN;",
      '["env"]': 'export const mode = process["env"];',
      分割代入: "const { env } = process; export { env };",
      "globalThis.process.env": "export const origin = globalThis.process.env;",
      "node:process": 'import { env } from "node:process"; export { env };',
      "process の import": 'import process from "process"; export const all = process;',
      動的な_import: 'const { env } = await import("node:process"); export { env };',
      "cloudflare:workers の env": 'import { env } from "cloudflare:workers"; export const bindings = env;',
      "cloudflare:workers の別名": 'import { env as bindings } from "cloudflare:workers"; export const all = bindings;',
    },
    good: {
      バインディング: "declare const context: { env: { AUTH_TRUSTED_ORIGIN: string } }; export const origin = context.env.AUTH_TRUSTED_ORIGIN;",
      引数: "export function createAuth(bindings: { APP_ORIGIN: string }) { return bindings.APP_ORIGIN; }",
      "cloudflare:workers の別の export": 'import { WorkerEntrypoint } from "cloudflare:workers"; export const entry = WorkerEntrypoint;',
    },
  },
};

const TYPED_ENV_CASES = {
  "node の型がある process.env": "export const origin = process.env.APP_ORIGIN;",
  "node の型がある別名": "const runtime = process; export const env = runtime.env;",
  "node の型がある分割代入": "const { env } = process; export { env };",
};

function probeFiles(id, kind, entries, at, preamble = "") {
  return Object.entries(entries).map(([name, code], index) => ({
    name,
    file: `${at.directory}/${id}-${kind}-${index}.${at.extension}`,
    text: `${preamble}\n${code}\nexport {};\n`,
  }));
}

function findingsFor(at, probes, ruleSet) {
  const virtualFiles = new Map(probes.map((probe) => [path.join(root, probe.file), probe.text]));
  const { findings } = check({ root, rules: ruleSet, scope, projects: [at.project], virtualFiles, files: new Set(probes.map((probe) => probe.file)) });
  return Map.groupBy(findings, (finding) => finding.file);
}

for (const [id, { at, preamble, bad, good }] of Object.entries(CASES)) {
  test(`${id} は型で参照先を解決し、言い換えた書き方でも失敗し、別物と注入は通す`, () => {
    const bads = probeFiles(id, "bad", bad, at, preamble);
    const goods = probeFiles(id, "good", good, at, preamble);
    const found = findingsFor(at, [...bads, ...goods], { [id]: rules[id] });
    const missed = bads.filter((probe) => !found.has(probe.file)).map((probe) => `${probe.name}: ${probe.text.trim().split("\n").at(-2)}`);
    const flagged = goods.filter((probe) => found.has(probe.file)).map((probe) => `${probe.name}: ${found.get(probe.file).map((hit) => hit.text).join(" / ")}`);
    assert.deepEqual(missed, [], `${id} が見逃した書き方`);
    assert.deepEqual(flagged, [], `${id} が止めた正しい書き方`);
  });
}

test("raw-process-env は node の型がある環境でも、別名・分割代入した process の env を止める", () => {
  const rule = { ...rules["raw-process-env"], include: ["apps/client/app/**"] };
  const probes = probeFiles("raw-process-env", "typed", TYPED_ENV_CASES, CLIENT);
  const found = findingsFor(CLIENT, probes, { "raw-process-env": rule });
  assert.deepEqual(probes.filter((probe) => !found.has(probe.file)).map((probe) => probe.name), []);
});

test("raw-process-env は packages の src でも止める", () => {
  const probes = probeFiles("raw-process-env", "package", { "process.env": "export const origin = process.env.APP_ORIGIN;", "node:process": 'import { env } from "node:process"; export { env };' }, PACKAGE);
  const found = findingsFor(PACKAGE, probes, { "raw-process-env": rules["raw-process-env"] });
  assert.deepEqual(probes.filter((probe) => !found.has(probe.file)).map((probe) => probe.name), []);
});

test("allow のファイルでは同じ書き方を通し、別のファイルから platform の生の値を別名で呼ぶと止める", () => {
  const platform = { ...CLIENT, directory: "apps/client/app/platform/banned-global-probe" };
  const exporter = { name: "platform", file: `${platform.directory}/raw.ts`, text: "export const send = fetch;\nexport const tick = setTimeout;\n" };
  const user = { name: "user", file: `${CLIENT.directory}/uses-platform-alias.ts`, text: 'import { send } from "./../platform/banned-global-probe/raw";\nsend("/api");\nexport {};\n' };
  const virtualFiles = new Map([exporter, user].map((probe) => [path.join(root, probe.file), probe.text]));
  const { findings } = check({ root, rules: { "raw-fetch": rules["raw-fetch"] }, scope, projects: [CLIENT.project], virtualFiles, files: new Set([exporter.file, user.file]) });
  assert.deepEqual(findings.map((finding) => `${finding.file}:${finding.line}`), [`${user.file}:2`]);
});

test("規則の設定の形が違えば失敗する", () => {
  assert.deepEqual(ruleProblems(rules), []);
  const problems = ruleProblems({ broken: { message: 1, include: "apps/**", targets: [{ name: "fetch", owners: [], use: "call" }] } });
  assert.ok(problems.some((problem) => problem.includes("message")));
  assert.ok(problems.some((problem) => problem.includes("include")));
  assert.ok(problems.some((problem) => problem.includes("owners")));
  assert.ok(problems.some((problem) => problem.includes("use must be")));
});

test("このリポジトリは banned-global の全ルールを通り、対象のファイルはすべて tsconfig に入っている", () => {
  const candidates = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  const output = [];
  const code = run({ root, log: (line) => output.push(line), candidates });
  assert.equal(code, 0, output.join("\n"));
  assert.deepEqual(uncoveredFiles(["apps/client/app/orphan.tsx"], rules, scope, new Set()), ["apps/client/app/orphan.tsx"]);
});
