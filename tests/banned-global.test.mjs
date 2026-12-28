import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { check, configProblems, configuredOwners, harnessScope, loadConfig, run, uncoveredFiles } from "../scripts/banned-global.mjs";
import { repositoryFiles } from "../scripts/repository-files.mjs";
import { globalFunctionForms, memberForms, memberWriteForms, moduleExportForms } from "./helpers/equivalent-forms.mjs";

const root = path.resolve(import.meta.dirname, "..");
const config = loadConfig(root);
const only = (id, rule = config.rules[id]) => ({ rules: { [id]: rule } });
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
      "?? の左": "const send = fetch ?? options.request; send(url);",
      代入式: "let send; (send = fetch)(url);",
      "??= の代入": "let send: typeof fetch | undefined; send ??= fetch; send(url);",
      "||= の代入": "let send: typeof fetch | undefined; send ||= fetch; send(url);",
      即時関数: "(() => fetch)()(url);",
      入れ子の戻り値: "function outer() { return function inner() { return fetch; }; } outer()()(url);",
      getter: "const api = { get send() { return fetch; } }; api.send(url);",
      配列の分割代入: "const [send] = [fetch]; send(url);",
      "for-of": "for (const send of [fetch]) send(url);",
      "Promise.resolve": "await Promise.resolve(fetch).then((send) => send(url));",
      Map: 'new Map([["send", fetch]]).get("send")?.(url);',
      変数からの分割代入: "const scope = { fetch }; const { fetch: send } = scope; send(url);",
      分割代入の既定値: "const { send = fetch } = {} as { send?: typeof fetch }; send(url);",
      呼ばない別名: "export const hooks = { request: fetch };",
      lib_の_callback: "await Promise.all([url].map(fetch));",
      型引数の関数: "const id = <T,>(value: T) => value; id(fetch)(url);",
      Proxy: "new Proxy(fetch, {})(url);",
      "Array.of": "Array.of(fetch)[0]?.(url);",
      宣言だけの関数: "declare function wrap(request: typeof fetch): typeof fetch; wrap(fetch)(url);",
      "null ?? fetch": "const send = null ?? fetch; send(url);",
      "undefined || fetch": "const send = undefined || fetch; send(url);",
      両方の枝が_fetch: "(url ? fetch : fetch)(url);",
      片方が_undefined: 'const send = typeof fetch === "function" ? fetch : undefined; send?.(url);',
      "bind の別名": "const send = fetch.bind(globalThis); send(url);",
      bind: "export const bound = fetch.bind(window);",
    },
    good: {
      postAuth: 'declare function postAuth(endpoint: string, body: object): Promise<Response>; await postAuth("sign-out", {});',
      注入の既定値: "export function fetchGardens(request: typeof fetch = fetch) { return request(url); }",
      引数に渡す: "function restoreSession(request: typeof fetch) { return request; } restoreSession(fetch);",
      bind_の注入: "export function load(request: typeof fetch = fetch.bind(globalThis)) { return request(url); }",
      注入の後回し: "const request = options.request ?? fetch; request(url);",
      独自の名前: "declare function refetch(): Promise<void>; await refetch();",
      同名の局所関数: "function fetch(input: string) { return input; } fetch(url);",
      独自のメソッド: "class Loader { #fetch(input: string) { return input; } load() { return this.#fetch(url); } }",
      別の物の同名メソッド: "declare const state: { self: { fetch(input: string): void } }; state.self.fetch(url);",
      型だけ: "type Request = typeof fetch; export const request: Request | undefined = undefined;",
      文字列: 'export const label = "fetch(url) は使わない";',
      条件式の注入: "const request = options.request ? options.request : fetch; request(url);",
      分割代入の引数の既定値: "export function load({ request = fetch }: { request?: typeof fetch }) { return request(url); }",
      引数の中の注入: "function load(options: { request: typeof fetch }) { return options.request; } load({ request: fetch });",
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
      "super()": "export class Stamp extends Date { constructor() { super(); } }",
      空の展開: "new Date(...[]);",
      長さ不明の展開: "declare const parts: number[]; new Date(...parts);",
      "空の組の Reflect.construct": "declare const none: []; Reflect.construct(Date, none);",
    },
    good: {
      注入口: "const now = options.now?.() ?? 0;",
      解析: "new Date(value).toISOString();",
      数値から: "new Date(0).getTime();",
      Date_parse: "Date.parse(value);",
      Date_UTC: "Date.UTC(2026, 0, 1);",
      instanceof: "export const isDate = (input: unknown) => input instanceof Date;",
      "Reflect.construct の引数あり": "Reflect.construct(Date, [value]);",
      "Reflect.construct の組": "declare const pair: [string]; Reflect.construct(Date, pair);",
      "super(value)": "export class Parsed extends Date { constructor(input: string) { super(input); } }",
      値のある展開: "new Date(...[value]);",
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
      "node:timers": 'import { setTimeout as later } from "node:timers"; later(tick, 100);',
      timers: 'import { setInterval as every } from "timers"; every(tick, 100);',
      "node:timers/promises": 'import { setTimeout as wait } from "node:timers/promises"; await wait(100);',
      "timers/promises の setInterval": 'import { setInterval as every } from "timers/promises"; for await (const _ of every(100)) break;',
      "Window の requestAnimationFrame": "self.requestAnimationFrame(tick);",
      requestIdleCallback: "requestIdleCallback(tick);",
      "window.setInterval": "window.setInterval(tick, 100);",
      "timers/promises の setTimeout": 'import { setTimeout as wait } from "timers/promises"; await wait(100);',
      "node:timers/promises の setInterval": 'import { setInterval as every } from "node:timers/promises"; for await (const _ of every(100)) break;',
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
      変数の展開: "const props = { dangerouslySetInnerHTML: { __html: markup } }; export const View = () => <div {...props} />;",
      "変数の createElement": 'const props = { dangerouslySetInnerHTML: { __html: markup } }; createElement("div", props);',
      srcDoc_の展開: 'const props = { srcDoc: markup, title: "x" }; export const View = () => <iframe {...props} />;',
      setAttribute: 'frame.setAttribute("srcdoc", markup);',
      setAttribute_の大文字: 'frame.setAttribute("SRCDOC", markup);',
      setAttributeNS: 'frame.setAttributeNS(null, "srcdoc", markup);',
      getOwnPropertyDescriptor: 'Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")?.set?.call(el, markup);',
      "Reflect.getOwnPropertyDescriptor": 'Reflect.getOwnPropertyDescriptor(Element.prototype, "outerHTML")?.set?.call(el, markup);',
      ShadowRoot: "declare const root: ShadowRoot; root.innerHTML = markup;",
      "ShadowRoot の setHTMLUnsafe": "declare const root: ShadowRoot; root.setHTMLUnsafe(markup);",
      parseHTMLUnsafe: "Document.parseHTMLUnsafe(markup);",
      writeln: "document.writeln(markup);",
    },
    good: {
      子要素: "export const View = () => <div>{markup}</div>;",
      読むだけ: "export const same = el.innerHTML === markup;",
      読むだけの分割代入: "const { innerHTML } = el; export const length = innerHTML.length;",
      textContent: "el.textContent = markup;",
      別の属性: 'frame.setAttribute("title", markup);',
      取り除く分割代入: 'import type { ComponentProps } from "react"; export function Frame({ srcDoc, ...rest }: ComponentProps<"iframe">) { return <iframe title="x" {...rest} />; }',
      残りの属性の展開: 'import type { ComponentProps } from "react"; export function Anchor(props: ComponentProps<"a">) { return <a {...props} />; }',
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
      "Reflect.get の process": 'export const origin = Reflect.get(globalThis, "process").env;',
      '["process"]': 'export const origin = globalThis["process"].env;',
      "self.process": "export const origin = self.process.env;",
      require: 'export const runtime = require("node:process");',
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
    code,
    file: `${at.directory}/${id}-${kind}-${index}.${at.extension}`,
    text: `${preamble}\n${code}\nexport {};\n`,
  }));
}

function findingsFor(at, probes, ruleSet) {
  const virtualFiles = new Map(probes.map((probe) => [path.join(root, probe.file), probe.text]));
  const { findings } = check({ root, config: ruleSet, scope, projects: [at.project], virtualFiles, files: new Set(probes.map((probe) => probe.file)) });
  return Map.groupBy(findings, (finding) => finding.file);
}

const caseResults = new Map();

function runCase(id) {
  if (!caseResults.has(id)) {
    const { at, preamble, bad, good } = CASES[id];
    const bads = probeFiles(id, "bad", bad, at, preamble);
    const goods = probeFiles(id, "good", good, at, preamble);
    caseResults.set(id, { bads, goods, found: findingsFor(at, [...bads, ...goods], only(id)) });
  }
  return caseResults.get(id);
}

function typedEnvFindings() {
  const probes = probeFiles("raw-process-env", "typed", TYPED_ENV_CASES, CLIENT);
  return { probes, found: findingsFor(CLIENT, probes, only("raw-process-env", { ...config.rules["raw-process-env"], include: ["apps/client/app/**"] })) };
}

for (const id of Object.keys(CASES)) {
  test(`${id} は型で参照先を解決し、言い換えた書き方でも失敗し、別物と注入は通す`, () => {
    const { bads, goods, found } = runCase(id);
    const missed = bads.filter((probe) => !found.has(probe.file)).map((probe) => `${probe.name}: ${probe.code}`);
    const flagged = goods.filter((probe) => found.has(probe.file)).map((probe) => `${probe.name}: ${found.get(probe.file).map((hit) => hit.text).join(" / ")}`);
    assert.deepEqual(missed, [], `${id} が見逃した書き方`);
    assert.deepEqual(flagged, [], `${id} が止めた正しい書き方`);
  });
}

test("raw-process-env は node の型がある環境でも、別名・分割代入した process の env を止める", () => {
  const { probes, found } = typedEnvFindings();
  assert.deepEqual(probes.filter((probe) => !found.has(probe.file)).map((probe) => probe.name), []);
});

test("raw-process-env は packages の src でも止める", () => {
  const probes = probeFiles("raw-process-env", "package", { "process.env": "export const origin = process.env.APP_ORIGIN;", "node:process": 'import { env } from "node:process"; export { env };' }, PACKAGE);
  const found = findingsFor(PACKAGE, probes, only("raw-process-env"));
  assert.deepEqual(probes.filter((probe) => !found.has(probe.file)).map((probe) => probe.name), []);
});

test("設定した所有者はどれも悪例のどれかで当たる（当たらない所有者を書き足さない）", () => {
  const badHits = Object.keys(CASES).flatMap((id) => {
    const { bads, found } = runCase(id);
    return bads.flatMap((probe) => found.get(probe.file) ?? []);
  });
  const matched = new Set([...badHits, ...[...typedEnvFindings().found.values()].flat()].filter((hit) => hit.owner).map((hit) => `${hit.rule} ${hit.target} ${hit.owner}`));
  const unmatched = configuredOwners(config).filter((owner) => !matched.has(owner));
  assert.deepEqual(unmatched, []);
});

const PLATFORM_ALIASES = {
  "raw-fetch": { exported: "export const send = fetch;", use: 'send("/api");' },
  "raw-timer": { exported: "export const later = setTimeout;", use: "later(() => {}, 10);" },
  "raw-web-storage": { exported: "export const store = window.localStorage;", use: 'store.getItem("key");' },
  "raw-random": { exported: "export const roll = Math.random;", use: "roll();" },
  "raw-fetch の let": { rule: "raw-fetch", exported: "export let sendLater = fetch;", use: 'sendLater("/api");' },
  "raw-fetch のオブジェクト": { rule: "raw-fetch", exported: "export const api = { fetch };", use: 'api.fetch("/api");' },
  "raw-fetch のオブジェクトの値": { rule: "raw-fetch", exported: "export const api = { send: fetch };", use: 'api.send("/api");' },
};

for (const [label, { rule: ruleId = label, exported, use }] of Object.entries(PLATFORM_ALIASES)) {
  const id = ruleId;
  test(`${label} は allow のファイルで通し、別のファイルから platform の生の値を別名で使うと止める`, () => {
    const platform = { file: "apps/client/app/platform/banned-global-probe/raw.ts", text: `${exported}\n` };
    const name = exported.match(/(?:const|let) (\w+)/u)[1];
    const user = { file: `${CLIENT.directory}/uses-platform-alias.ts`, text: `import { ${name} } from "./../platform/banned-global-probe/raw";\n${use}\nexport {};\n` };
    const rule = { ...config.rules[id], include: ["apps/client/app/**"], allow: ["apps/client/app/platform/**"] };
    const virtualFiles = new Map([platform, user].map((probe) => [path.join(root, probe.file), probe.text]));
    const { findings } = check({ root, config: only(id, rule), scope, projects: [CLIENT.project], virtualFiles, files: new Set([platform.file, user.file]) });
    assert.deepEqual(findings.map((finding) => `${finding.file}:${finding.line}`), [`${user.file}:2`]);
  });
}

test("規則の設定の形が違えば失敗する", () => {
  assert.deepEqual(configProblems(config), []);
  const problems = configProblems({
    extra: true,
    rules: {
      broken: { message: 1, include: "apps/**", exclude: [], targets: [{ kind: "symbol", name: "fetch", names: [], owners: [], use: "call", unresolvedGlobal: 1, propertyKey: "yes" }, { kind: "pattern" }, { kind: "module-specifier" }, { kind: "attribute" }] },
      empty: { message: "x", targets: [] },
    },
  });
  for (const expected of ["unknown top-level key extra", "[broken] message", "[broken] include", "[broken] unknown key exclude", "does not take name", "needs names", "needs owners", "use must be", "unresolvedGlobal must be", "propertyKey must be", "target kind must be", "needs specifiers", "attribute target needs names", "[empty] targets"]) {
    assert.ok(problems.some((problem) => problem.includes(expected)), `${expected} が報告されない: ${problems.join(" / ")}`);
  }
});

test("このリポジトリは banned-global の全ルールを通り、対象のファイルはすべて tsconfig に入っている", () => {
  const output = [];
  const code = run({ root, log: (line) => output.push(line), candidates: repositoryFiles(root, ["."]) });
  assert.equal(code, 0, output.join("\n"));
  assert.deepEqual(uncoveredFiles(["apps/client/app/orphan.tsx"], config, scope, new Set()), ["apps/client/app/orphan.tsx"]);
});
