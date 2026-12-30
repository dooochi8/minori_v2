import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { check, configProblems, configuredTargets, describeFindings, harnessScope, loadConfig, run } from "../scripts/banned-global.mjs";
import { repositoryFiles } from "../scripts/repository-files.mjs";
import { attributeForms, globalFunctionForms, memberForms, memberWriteForms, moduleExportForms, reflectGetForms } from "./helpers/equivalent-forms.mjs";

const root = path.resolve(import.meta.dirname, "..");
const config = loadConfig(root);
const only = (id, rule) => ({ rules: { [id]: rule } });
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
      代入の分割代入: "let send: typeof fetch; ({ fetch: send } = globalThis); send(url);",
      引用符つきキーの代入の分割代入: 'let send: typeof fetch; ({ "fetch": send } = globalThis); send(url);',
      計算キーの代入の分割代入: 'let send: typeof fetch; ({ ["fetch"]: send } = globalThis); send(url);',
      引用符つきキーの分割代入: 'const { "fetch": send } = globalThis; send(url);',
      配列の中の代入の分割代入: 'let send: typeof fetch; [{ "fetch": send }] = [globalThis]; send(url);',
      組の中の代入の分割代入: "declare const pair: [string, typeof globalThis]; let send: typeof fetch; [, { fetch: send }] = pair; send(url);",
      短縮形の代入の分割代入: "let fetch: typeof globalThis.fetch; ({ fetch } = globalThis); fetch(url);",
      入れ子の代入の分割代入: "let send: typeof fetch; ({ self: { fetch: send } } = globalThis); send(url);",
      "for-of の分割代入": "let send: typeof fetch; for ({ fetch: send } of [globalThis]) send(url);",
      合併型のキー: 'declare const key: "fetch" | "crypto"; export const value = globalThis[key];',
      "getOwnPropertyDescriptor": 'Object.getOwnPropertyDescriptor(globalThis, "fetch")?.value(url);',
      ...reflectGetForms("globalThis", "fetch", "(url)"),
      "false || fetch": "const send = false || fetch; send(url);",
      "void 0 ?? fetch": "const send = void 0 ?? fetch; send(url);",
      '"" || fetch': 'const send = "" || fetch; send(url);',
      any_の関数に渡す: 'JSON.parse("0")(url, fetch);',
      "bind を取り出す": "export const binder = fetch.bind;",
      "bind そのものを渡す": "function keep(value: unknown) { return value; } keep(fetch.bind);",
      残余引数の2つ目: "const last = (...items: (typeof fetch | string)[]) => items.at(-1); last(url, fetch);",
      残りを受ける代入の分割代入: "let send: typeof fetch; let rest: object; ({ fetch: send, ...rest } = globalThis); send(url); export { rest };",
      配列型の代入の分割代入: "declare const scopes: (typeof globalThis)[]; let send: typeof fetch; [{ fetch: send }] = scopes; send(url);",
      "?? の右で_bind を取り出す": "function keep(value: unknown) { return value; } keep(options.request ?? fetch.bind);",
      "U+2028 のあと": 'const gap = "\u2028\u2028\u2028\u2028"; fetch(gap);',
      条件に置く: "export const target = fetch ? url : options;",
      残余引数: "const first = (...items: (typeof fetch)[]) => items[0]; first(fetch)?.(url);",
      部品の子: "function View({ children }: { children: typeof fetch }) { void children(url); return null; } export const Page = () => <View>{fetch}</View>;",
      名前空間のライブラリの部品の属性: 'import * as Router from "react-router"; export const View = () => <Router.Link to="/" onMouseEnter={fetch} />;',
      ライブラリの部品の属性: 'import { Link } from "react-router"; export const View = () => <Link to="/" onClick={() => {}} onMouseEnter={fetch} />;',
      素の要素の属性: "export const View = () => <div onClick={fetch} />;",
      オブジェクトに入れて_lib_へ渡す: "Object.freeze({ http: { request: fetch } });",
      注入の既定値: "export function fetchGardens(request: typeof fetch = fetch) { return request(url); }",
      引数に渡す: "function restoreSession(request: typeof fetch) { return request; } restoreSession(fetch);",
      bind_の注入: "export function load(request: typeof fetch = fetch.bind(globalThis)) { return request(url); }",
      注入の後回し: "const request = options.request ?? fetch; request(url);",
      条件式の注入: "const request = options.request ? options.request : fetch; request(url);",
      分割代入の引数の既定値: "export function load({ request = fetch }: { request?: typeof fetch }) { return request(url); }",
      引数の中の注入: "function load(options: { request: typeof fetch }) { return options.request; } load({ request: fetch });",
      typeof: 'export const supported = typeof fetch === "function";',
      "|| の右": "const request = options.request || fetch; request(url);",
      短縮プロパティで渡す: "function load(tools: { fetch: typeof globalThis.fetch }) { return tools.fetch; } load({ fetch });",
      部品の属性: "function View({ request }: { request: typeof fetch }) { void request(url); return null; } export const Page = () => <View request={fetch} />;",
      memo_の部品の属性: 'import { memo } from "react"; const View = memo(function View({ request }: { request: typeof fetch }) { void request(url); return null; }); export const Page = () => <View request={fetch} />;',
      自作の_context: 'import { createContext } from "react"; const Request = createContext<typeof fetch | null>(null); export const View = () => <Request.Provider value={fetch} />;',
      部品の属性のオブジェクト: "function View({ http }: { http: { request: typeof fetch } }) { void http.request(url); return null; } export const Page = () => <View http={{ request: fetch }} />;",
      入れ子のオブジェクトで渡す: "function load(options: { http: { request: typeof fetch } }) { return options.http.request; } load({ http: { request: fetch } });",
    },
    good: {
      postAuth: 'declare function postAuth(endpoint: string, body: object): Promise<Response>; await postAuth("sign-out", {});',
      Set_を回す代入の分割代入: "let size: number; for ({ size } of new Set([new Map()])) size.toFixed();",
      Set_の中の組の代入の分割代入: "let size: number; for ([{ size }] of new Set([[new Map()]])) size.toFixed();",
      独自の名前: "declare function refetch(): Promise<void>; await refetch();",
      同名の局所関数: "function fetch(input: string) { return input; } fetch(url);",
      独自のメソッド: "class Loader { #fetch(input: string) { return input; } load() { return this.#fetch(url); } }",
      別の物の同名メソッド: "declare const state: { self: { fetch(input: string): void } }; state.self.fetch(url);",
      型だけ: "type Request = typeof fetch; export const request: Request | undefined = undefined;",
      文字列: 'export const label = "fetch(url) は使わない";',
      apiFetch_の既定値: 'declare function apiFetch(input: string): Promise<Response>; export function fetchGardens(request: typeof fetch = apiFetch) { return request(url); }',
      apiFetch_の後回し: 'declare function apiFetch(input: string): Promise<Response>; const request = options.request ?? apiFetch; request(url);',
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
      "Date.apply": "Date.apply(undefined);",
      "globalThis.Reflect.construct": "globalThis.Reflect.construct(Date, []);",
      'Reflect["construct"]': 'Reflect["construct"](Date, []);',
      "Reflect.construct の別名": "const { construct } = Reflect; construct(Date, []);",
      callback: "[value].map(Date);",
      "bind した_callback": "[value].map(Date.bind(undefined));",
      長さ不明の配列の展開: "declare const parts: number[]; new Date(...[...parts]);",
      "globalThis.Date の_callback": "[value].map(globalThis.Date);",
      '["Date"] の_callback': '[value].map(globalThis["Date"]);',
      '["Date"] の_Reflect.apply': 'Reflect.apply(globalThis["Date"], undefined, []);',
      省略可能な引数に渡す: "function run(stamp?: () => string) { return stamp?.(); } run(Date);",
      省略可能な型の引数に渡す: "function make(Clock?: new () => Date) { return Clock && new Clock(); } make(Date);",
      引数なしの型で受ける: "const Clock: new () => Date = Date; new Clock();",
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
      "別の物の Reflect.construct": "Reflect.construct(Map, []);",
      "DateConstructor の引数": "function parse(Clock: DateConstructor) { return new Clock(value); } parse(Date);",
      引数を取る型で受ける: "const Parse: new (input: string) => Date = Date; new Parse(value);",
      "値を取る別の_Reflect.apply": "Reflect.apply(Math.max, undefined, [1, 2]);",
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
      自作の型で受ける: "function fill(host: { innerHTML: string }) { host.innerHTML = markup; } fill(el);",
      あとから代入: "const props: Record<string, unknown> = {}; props.dangerouslySetInnerHTML = { __html: markup }; export const View = () => <div {...props} />;",
      'あとから代入の["x"]': 'const props: Record<string, unknown> = {}; props["srcDoc"] = markup; export const View = () => <iframe title="x" {...props} />;',
      短縮プロパティ: 'const dangerouslySetInnerHTML = { __html: markup }; createElement("div", { dangerouslySetInnerHTML });',
      "型を宣言した値の Object.defineProperties": "declare const descriptors: { innerHTML: PropertyDescriptor }; Object.defineProperties(el, descriptors);",
      リテラルの中の展開: "declare const values: { innerHTML: string }; Object.assign(el, { ...values });",
      "JSX のリテラルの中の展開": 'declare const props: { srcDoc: string }; export const View = () => <iframe {...{ title: "x", ...props }} />;',
      "for-in の書き込み": "for (el.innerHTML in { value: 1 }) break;",
      "型を宣言した値の Object.assign": "declare const values: { innerHTML: string }; Object.assign(el, values);",
      型を宣言した_props_の展開: "declare const props: { dangerouslySetInnerHTML: { __html: string } }; export const View = () => <div {...props} />;",
      自作の部品の属性: "declare function Frame(props: { srcDoc: string }): null; export const View = () => <Frame srcDoc={markup} />;",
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
      ...attributeForms("frame", "srcdoc", "markup"),
      getOwnPropertyDescriptor: 'Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")?.set?.call(el, markup);',
      "Reflect.getOwnPropertyDescriptor": 'Reflect.getOwnPropertyDescriptor(Element.prototype, "outerHTML")?.set?.call(el, markup);',
      ShadowRoot: "declare const root: ShadowRoot; root.innerHTML = markup;",
      "ShadowRoot の setHTMLUnsafe": "declare const root: ShadowRoot; root.setHTMLUnsafe(markup);",
      parseHTMLUnsafe: "Document.parseHTMLUnsafe(markup);",
      writeln: "document.writeln(markup);",
    },
    good: {
      子要素: "export const View = () => <div>{markup}</div>;",
      "Reflect.get で読む": 'export const html = Reflect.get(el, "innerHTML");',
      読むだけ: "export const same = el.innerHTML === markup;",
      読むだけの代入の分割代入: "let html: string; ({ innerHTML: html } = el); export const length = html.length;",
      名前空間つきの属性: 'export const View = () => <use xlink:href="#icon" />;',
      "srcdoc を外す": 'frame.removeAttribute("srcdoc"); frame.getAttribute("srcdoc");',
      "srcdoc を後ろの引数で渡す": 'frame.setAttribute("title", "srcdoc");',
      '["x"] で読む': 'export const html = el["innerHTML"];',
      文字ごとに読む: "for (const letter of el.innerHTML) letter.trim();",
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
      別名の分割代入: "const { env: settings } = process; export { settings };",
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
      再export: 'export { env } from "node:process";',
      "cloudflare:workers の再 export": 'export { env } from "cloudflare:workers";',
    },
    good: {
      バインディング: "declare const context: { env: { AUTH_TRUSTED_ORIGIN: string } }; export const origin = context.env.AUTH_TRUSTED_ORIGIN;",
      関数が返す別の物: "declare function host(): { process: { env: string } }; export const origin = host().process.env;",
      引数の_self: "export function read(self: { process: { env: string } }) { return self.process.env; }",
      引数の足りない_Reflect_get: "export const origin = Reflect.get(globalThis).env;",
      "別の物の Reflect.get": 'declare const host: { process: { env: string } }; export const origin = Reflect.get(host, "process").env;',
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

const missedNames = (probes, found) => probes.filter((probe) => !found.has(probe.file)).map((probe) => `${probe.name}: ${probe.code}`);

function runCases() {
  const cases = Object.entries(CASES).map(([id, { at, preamble, bad, good }]) => ({ id, at, bads: probeFiles(id, "bad", bad, at, preamble), goods: probeFiles(id, "good", good, at, preamble) }));
  const found = [CLIENT, API].flatMap((at) => [...findingsFor(at, cases.filter((entry) => entry.at === at).flatMap(({ bads, goods }) => [...bads, ...goods]), config)]);
  const hits = new Map(found);
  return new Map(cases.map(({ id, bads, goods }) => {
    const own = new Map([...bads, ...goods].map(({ file }) => [file, (hits.get(file) ?? []).filter((hit) => hit.rule === id)]).filter(([, matched]) => matched.length > 0));
    return [id, { bads, goods, found: own }];
  }));
}

const caseResults = runCases();
const typedEnvProbes = probeFiles("raw-process-env", "typed", TYPED_ENV_CASES, CLIENT);
const typedEnvFound = findingsFor(CLIENT, typedEnvProbes, only("raw-process-env", { ...config.rules["raw-process-env"], include: ["apps/client/app/**"] }));

test("harness.banned-global.json の全ルールに、言い換えの悪例と通す良例がある", () => {
  assert.deepEqual(Object.keys(CASES).toSorted(), Object.keys(config.rules).toSorted());
});

test("悪例と良例は構文として正しい（構文エラーのために当たった例を数えない）", () => {
  const broken = [...caseResults.values()].flatMap(({ bads, goods }) => [...bads, ...goods]).concat(typedEnvProbes).filter(({ file, text }) => {
    const { diagnostics } = ts.transpileModule(text, { fileName: file, reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
    return diagnostics.length > 0;
  });
  assert.deepEqual(broken.map(({ name, code }) => `${name}: ${code}`), []);
});

for (const [id, { bads, goods, found }] of caseResults) {
  test(`${id} は型で参照先を解決し、言い換えた書き方でも失敗し、別物と注入は通す`, () => {
    const flagged = goods.filter((probe) => found.has(probe.file)).map((probe) => `${probe.name}: ${found.get(probe.file).map((hit) => hit.text).join(" / ")}`);
    assert.deepEqual(missedNames(bads, found), [], `${id} が見逃した書き方`);
    assert.deepEqual(flagged, [], `${id} が止めた正しい書き方`);
  });
}

test("raw-process-env は node の型がある環境でも、別名・分割代入した process の env を止める", () => {
  assert.deepEqual(missedNames(typedEnvProbes, typedEnvFound), []);
});

test("raw-process-env は packages の src でも止める", () => {
  const probes = probeFiles("raw-process-env", "package", { "process.env": "export const origin = process.env.APP_ORIGIN;", "node:process": 'import { env } from "node:process"; export { env };' }, PACKAGE);
  assert.deepEqual(missedNames(probes, findingsFor(PACKAGE, probes, config)), []);
});

test("設定した対象はどれも悪例のどれかで当たる（当たらない名前や持ち主を書き足さない）", () => {
  const key = ({ rule, target, owner }) => [rule, target, owner ?? "-"].join(" ");
  const badHits = [...caseResults.values()].flatMap(({ bads, found }) => bads.flatMap((probe) => found.get(probe.file) ?? []));
  const matched = new Set([...badHits, ...[...typedEnvFound.values()].flat()].map(key));
  assert.deepEqual(configuredTargets(config).map(key).filter((target) => !matched.has(target)), []);
});

const PLATFORM_ALIASES = [
  { name: "fetch の const", rule: "raw-fetch", exported: "export const send = fetch;", use: 'send("/api");' },
  { name: "fetch の let", rule: "raw-fetch", exported: "export let sendLater = fetch;", use: 'sendLater("/api");' },
  { name: "fetch の短縮プロパティ", rule: "raw-fetch", exported: "export const api = { fetch };", use: 'api.fetch("/api");' },
  { name: "fetch のオブジェクトの値", rule: "raw-fetch", exported: "export const api = { send: fetch };", use: 'api.send("/api");' },
  { name: "setTimeout", rule: "raw-timer", exported: "export const later = setTimeout;", use: "later(() => {}, 10);" },
  { name: "localStorage", rule: "raw-web-storage", exported: "export const store = window.localStorage;", use: 'store.getItem("key");' },
  { name: "Math.random", rule: "raw-random", exported: "export const roll = Math.random;", use: "roll();" },
];

test("allow のファイルでは生の値を通し、別のファイルから platform の生の値を別名で使うと止める", () => {
  const probes = PLATFORM_ALIASES.map((alias, index) => {
    const exportedName = alias.exported.match(/(?:const|let) (\w+)/u)[1];
    return {
      ...alias,
      platform: { file: `apps/client/app/platform/banned-global-probe/raw-${index}.ts`, text: `${alias.exported}\n` },
      user: { file: `${CLIENT.directory}/uses-platform-alias-${index}.ts`, text: `import { ${exportedName} } from "./../platform/banned-global-probe/raw-${index}";\n${alias.use}\nexport {};\n` },
    };
  });
  const found = findingsFor(CLIENT, probes.flatMap(({ platform, user }) => [platform, user]), config);
  const reported = probes.map(({ name, platform, user }) => ({ name, platform: found.get(platform.file) ?? [], user: (found.get(user.file) ?? []).map((hit) => `${hit.rule}:${hit.line}`) }));
  assert.deepEqual(reported, probes.map(({ name, rule }) => ({ name, platform: [], user: [`${rule}:2`] })));
});

test("規則の設定の形が違えば失敗する", () => {
  assert.deepEqual(configProblems(config), []);
  assert.deepEqual(configProblems({ rules: { strict: { ...config.rules["raw-fetch"], allow: [] } } }), []);
  assert.deepEqual(configProblems({}), ["rules must have at least one rule"]);
  const problems = configProblems({
    extra: true,
    rules: {
      broken: { message: 1, include: "apps/**", exclude: [], targets: [{ kind: "symbol", name: "fetch", names: [], owners: [], use: "reference", unresolvedGlobal: 1, propertyKey: true }, { kind: "pattern" }, { kind: "module-specifier" }, { kind: "attribute" }, { kind: "written-key" }] },
      empty: { message: "x", targets: [] },
      text: { message: "x", allow: [1], targets: "fetch" },
    },
  });
  for (const expected of ["unknown top-level key extra", "[broken] message", "[broken] include", "[broken] unknown key exclude", "does not take name", "needs names", "needs owners", "does not take use", "unresolvedGlobal must be", "does not take propertyKey", "written-key target needs names", "target kind must be", "needs specifiers", "attribute target needs names", "[empty] targets", "[empty] include", "[empty] allow", "[text] allow", "[text] targets"]) {
    assert.ok(problems.some((problem) => problem.includes(expected)), `${expected} が報告されない: ${problems.join(" / ")}`);
  }
});

test("設定の形が違えば、CLI は理由を出して走査の前に失敗する", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "banned-global-"));
  try {
    writeFileSync(path.join(directory, "harness.banned-global.json"), JSON.stringify({ rules: {} }));
    const { status, stdout } = spawnSync(process.execPath, [path.join(root, "scripts/banned-global.mjs")], { cwd: directory, encoding: "utf8" });
    assert.deepEqual({ status, stdout }, { status: 1, stdout: "✖ rules must have at least one rule\n" });
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("tsconfig を読めないプロジェクトは、飛ばさずに失敗する", () => {
  assert.throws(() => check({ root, config, scope, projects: ["docs"] }), /tsconfig\.json/u);
});

test("同じ名前を見る2つのルールは、それぞれ報告する", () => {
  const probe = { file: `${CLIENT.directory}/two-rules.ts`, text: 'fetch("/api");\nexport {};\n' };
  const rule = config.rules["raw-fetch"];
  const found = findingsFor(CLIENT, [probe], { rules: { first: rule, second: rule } });
  assert.deepEqual(describeFindings(found.get(probe.file), { rules: { first: rule, second: rule } }), ["first", "second"].flatMap((id) => [
    `\n✖ [${id}] 1 found`,
    `    ${probe.file}:1  fetch("/api");  (fetch)`,
    `  → ${rule.message}`,
  ]));
});

test("違反も漏れもなければ、ルールとファイルの数を出して成功する", () => {
  const output = [];
  assert.equal(run({ root, log: (line) => output.push(line), projects: ["packages/db"], listFiles: () => [] }), 0);
  assert.match(output.join("\n"), /^banned-global: 9 rules passed in \d+ files\.$/u);
});

test("このリポジトリは banned-global の全ルールを通り、対象なのに tsconfig に入っていないファイルだけを失敗にする", () => {
  const orphan = "apps/client/app/orphan.tsx";
  const output = [];
  const code = run({ root, log: (line) => output.push(line), listFiles: () => [...repositoryFiles(root, ["."]), orphan] });
  assert.deepEqual(output, [`✖ ${orphan} はどの tsconfig にも入っておらず、型で参照先を確かめられない。tsconfig の include に入れる。`]);
  assert.equal(code, 1);
});

test("同じファイルの別名とオブジェクトの書き込みは、元の1か所だけを報告する", () => {
  const reports = (id, label) => {
    const { bads, found } = caseResults.get(id);
    return found.get(bads.find(({ name }) => name === label).file).length;
  };
  assert.equal(reports("raw-fetch", "別名代入"), 1);
  assert.equal(reports("raw-inner-html", "Object.assign"), 1);
});
