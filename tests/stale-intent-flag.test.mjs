import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { explainUnscopedIntentFlag, unscopedIntentFlags } from "../scripts/stale-intent-flag.mjs";

const repositoryRoot = new URL("../", import.meta.url);
const REVIEWED_DEFERRED_FLAGS = {
  "apps/client/app/mail-compose/components.tsx": { revealNoticeAfterRequest: 2 },
  "apps/client/app/routes/home.tsx": { focusAfterRetry: 1 },
};

function sourceFiles() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "apps/*.ts", "apps/*.tsx", "packages/*.ts", "packages/*.tsx"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\0")
    .filter((file) => file !== "" && !file.endsWith(".d.ts"));
}

function countByRef(findings) {
  const counts = {};
  for (const finding of findings) ((counts[finding.file] ??= {})[finding.ref] = (counts[finding.file]?.[finding.ref] ?? 0) + 1);
  return counts;
}

test("真偽値の useRef の目印は、変えた直後の try/finally・.finally・effect の cleanup で戻す（stale-intent-flag）", () => {
  const files = sourceFiles();
  assert.ok(files.some((file) => file.startsWith("apps/client/app/")), "apps/client/app の .ts・.tsx を読めていない");
  const findings = files.flatMap((file) => unscopedIntentFlags(file, readFileSync(new URL(file, repositoryRoot), "utf8")));
  const unreviewed = findings.filter((finding) => REVIEWED_DEFERRED_FLAGS[finding.file]?.[finding.ref] === undefined);
  assert.deepEqual(unreviewed.map(explainUnscopedIntentFlag), []);
  assert.deepEqual(countByRef(findings.filter((finding) => !unreviewed.includes(finding))), REVIEWED_DEFERRED_FLAGS, "後で使う目印の件数は REVIEWED_DEFERRED_FLAGS と一致させる（増やさない、直したら減らす）");
});

const labels = (findings) => findings.map((finding) => `${finding.ref}:${finding.line}`);
const component = (body) => `function View({ load, onSelect, ok }) {\n${body}\n  return null;\n}`;

test("#398 の修正前の形（園切替の目印を立てたまま戻さない）を見つけ、直後の try/finally で戻せば通す", () => {
  const before = component(`  const switchingGarden = useRef(false);
  function switchGarden(id) {
    switchingGarden.current = true;
    onSelect(id);
  }`);
  assert.deepEqual(labels(unscopedIntentFlags("guard.tsx", before)), ["switchingGarden:4"]);
  const after = before.replace("    onSelect(id);\n", "    try { onSelect(id); } finally { switchingGarden.current = false; }\n");
  assert.deepEqual(unscopedIntentFlags("guard.tsx", after), []);
});

test("#375 の修正前の形（finally が別の目印だけ戻し、通知の目印は表示が変わる経路でしか戻らない）を見つける", () => {
  const before = component(`  const requestPending = useRef(false);
  const revealNotice = useRef(false);
  useFocusOnChange(load.kind, () => {
    if (!revealNotice.current) return null;
    revealNotice.current = false;
    return null;
  });
  async function generate() {
    requestPending.current = true; revealNotice.current = true;
    try { await load(); }
    finally { requestPending.current = false; }
  }`);
  assert.deepEqual(labels(unscopedIntentFlags("compose.tsx", before)), ["revealNotice:10"]);
});

test("変えてから finally までの間に、早期 return・例外・分岐の経路があれば見つける", () => {
  const source = component(`  const busy = useRef(false);
  async function earlyReturn() {
    busy.current = true;
    if (!ok) return;
    try { await load(); } finally { busy.current = false; }
  }
  async function mayThrow() {
    busy.current = true;
    const prepared = load.prepare();
    try { await prepared; } finally { busy.current = false; }
  }
  async function branch() {
    busy.current = true;
    if (ok) { try { await load(); } finally { busy.current = false; } }
  }
  async function lateTry() {
    try { await load(); } finally { busy.current = false; }
    busy.current = true;
  }
  function straight() {
    busy.current = true;
    onSelect();
    busy.current = false;
  }`);
  assert.deepEqual(labels(unscopedIntentFlags("view.tsx", source)), ["busy:4", "busy:9", "busy:14", "busy:19", "busy:22"]);
});

test("finally・.finally・cleanup で戻す書き込みが条件付き、入れ子の関数の中、別の値なら見つける", () => {
  const source = component(`  const busy = useRef(false);
  async function conditional() {
    busy.current = true;
    try { await load(); } finally { if (ok) busy.current = false; }
  }
  async function nested() {
    busy.current = true;
    try { await load(); } finally { onSelect(() => { busy.current = false; }); }
  }
  async function wrongValue() {
    busy.current = true;
    try { await load(); } finally { busy.current = true; }
  }
  function unrelatedPromise() {
    busy.current = true;
    void load();
    Promise.resolve().finally(() => { busy.current = false; });
  }
  function thenInsteadOfFinally() {
    busy.current = true;
    void load().then(() => { busy.current = false; });
  }
  function returnsClosure() {
    busy.current = true;
    return () => { busy.current = false; };
  }
  useEffect(() => () => { busy.current = false; }, []);
  function resetOnlyOnUnmount() { busy.current = true; }`);
  assert.deepEqual(labels(unscopedIntentFlags("view.tsx", source)), ["busy:4", "busy:8", "busy:12", "busy:13", "busy:16", "busy:21", "busy:25", "busy:29"]);
});

test("effect でない呼び出し・effect の早期 return・finally の中の先行する文・論理代入での戻し・try の中のコールバックを見つける", () => {
  const source = component(`  const busy = useRef(false);
  subscribe(() => {
    busy.current = true;
    return () => { busy.current = false; };
  });
  useEffect(() => {
    busy.current = true;
    if (!ok) return;
    return () => { busy.current = false; };
  });
  async function logsFirst() {
    busy.current = true;
    try { await load(); } finally { onSelect(); busy.current = false; }
  }
  async function returnsFirst() {
    busy.current = true;
    try { await load(); } finally { if (ok) return; busy.current = false; }
  }
  async function logicalRestore() {
    busy.current = true;
    try { await load(); } finally { busy.current ||= false; }
  }
  function callbackInTry() {
    try { load.items.forEach(() => { busy.current = true; }); } finally { busy.current = false; }
  }
  function getterInTry() {
    try { return { get value() { busy.current = true; return 1; } }; } finally { busy.current = false; }
  }
  function setAgainInFinally() {
    try { load(); } finally { busy.current = false; busy.current = true; }
  }`);
  assert.deepEqual(labels(unscopedIntentFlags("view.tsx", source)), ["busy:4", "busy:8", "busy:13", "busy:17", "busy:21", "busy:25", "busy:28", "busy:31"]);
});

test("await・return の .finally、式を本体にしたコールバック、catch の中、括弧で包んだ書き込み、useEffect の cleanup は通す", () => {
  const source = component(`  const busy = useRef(false);
  async function awaited() {
    busy.current = true;
    await load().finally(() => busy.current = false);
  }
  function returned() {
    busy.current = true;
    return load().finally(() => { busy.current = false; });
  }
  async function inCatch() {
    try { await load(); } catch { busy.current = true; onSelect(); } finally { busy.current = false; }
  }
  async function parenthesized() {
    (busy.current = true);
    try { await load(); } finally { busy.current = false; }
  }
  useEffect(() => {
    busy.current = true;
    return () => { busy.current = false; };
  }, []);`);
  assert.deepEqual(unscopedIntentFlags("view.tsx", source), []);
});

test("言い換えた書き方（別名・添字・論理代入・React.useRef・型引数・型の付け直し）でも見つける", () => {
  const source = component(`  const busy = React.useRef<boolean>(false);
  const alias = busy;
  const done = useRef(true);
  function viaAlias() { alias.current = true; }
  function viaIndex() { busy["current"] = true; }
  function viaOr() { busy.current ||= true; }
  function viaNullish() { busy.current ??= true; }
  function viaAnd() { done.current &&= false; }
  function viaAssertion() { (done.current as boolean) = false; }
  function viaParentheses() { busy.current = (true); }
  function inCondition() { ok && (busy.current = true); }`);
  assert.deepEqual(labels(unscopedIntentFlags("view.tsx", source)), ["busy:5", "busy:6", "busy:7", "busy:8", "done:9", "done:10", "busy:11", "busy:12"]);
});

test("同じ名前の別の変数は、宣言ごとに区別する", () => {
  const source = `function First() {
  const flag = useRef(false);
  function start() { flag.current = true; }
  return null;
}
function Second() {
  const flag = useRef(true);
  function start() { flag.current = true; }
  return null;
}
function Third() {
  const flag = { current: false };
  function start() { flag.current = true; }
  return null;
}`;
  assert.deepEqual(labels(unscopedIntentFlags("view.tsx", source)), ["flag:3"]);
});

test("直後の try/finally・Promise の .finally・effect の cleanup で戻す形と、初期値へ戻すだけの書き込みは通す", () => {
  const source = component(`  const gate = useRef(false);
  const more = useRef(false);
  const mounted = useRef(false);
  const lock = useRef(false);
  const other = useRef(false);
  async function download() {
    if (gate.current) return;
    gate.current = true; other.current = true;
    try { await load(); } finally { gate.current = false; other.current = false; }
  }
  function loadMore() {
    more.current = true;
    void load().then(onSelect).finally(() => { more.current = false; });
  }
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function discard() {
    try {
      lock.current = true;
      if (!ok) return;
      onSelect();
    } finally {
      lock.current = false;
    }
  }
  function reset() { lock.current = false; }`);
  assert.deepEqual(unscopedIntentFlags("view.tsx", source), []);
});

test("真偽値でない目印（何についての目印かを持つ ref）は対象にしない", () => {
  const source = component(`  const focusAfter = useRef<{ id: string } | null>(null);
  const copied = useRef<string | null>(null);
  function toggle(id) { focusAfter.current = { id }; copied.current = "body"; }`);
  assert.deepEqual(unscopedIntentFlags("view.tsx", source), []);
});

test("説明は、戻る経路が構造で保証されていないことと直し方を示す", () => {
  const message = explainUnscopedIntentFlag({ file: "a.tsx", line: 3, ref: "busy" });
  assert.ok(message.startsWith("a.tsx:3 busy を初期値から変えたあと、例外や早期 return を含むすべての経路で戻ることが構造で保証されていない。"));
});
