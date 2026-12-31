import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ALWAYS_LOADED, CLAIMS, collect, isAgentFacing } from "../scripts/agent-text-inventory.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const CLASSES = new Set(["judgment", "enforced", "restates"]);
const IMPORT_HISTORY = "docs/skill-sources.md";

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function read(relative) {
  return readFileSync(path.join(root, relative), "utf8");
}

function mergeBase() {
  const hasMain = spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"], { cwd: root }).status === 0;
  assert.ok(hasMain, "origin/main が無い。git fetch origin main を実行してから再実行する。");
  return git(["merge-base", "HEAD", "origin/main"]).trim();
}

function total(allowance) {
  return typeof allowance === "number" ? allowance : Object.values(allowance ?? {}).reduce((sum, count) => sum + count, 0);
}

function baselineGrowth(previous, next) {
  const growth = [];
  const previouslyAdopted = new Set(previous.adopted ?? []);
  const nowAdopted = new Set(next.adopted ?? []);
  for (const [ruleId, files] of Object.entries(next)) {
    if (ruleId === "adopted") continue;
    const newlyAdopted = !previouslyAdopted.has(ruleId) && !Object.hasOwn(previous, ruleId) && nowAdopted.has(ruleId);
    if (newlyAdopted) continue;
    for (const [file, allowance] of Object.entries(files)) {
      const before = total(previous[ruleId]?.[file]);
      const after = total(allowance);
      if (after > before) growth.push(`${ruleId} ${file}: ${before} → ${after}`);
    }
  }
  return growth;
}

function enforcementExists(reference) {
  if (reference.startsWith("harness:")) {
    return JSON.parse(read("harness.config.json")).rules.some((rule) => rule.id === reference.slice("harness:".length));
  }
  const [file, name] = reference.split("#");
  if (name === undefined || !existsSync(path.join(root, file))) return false;
  const content = read(file);
  if (file.endsWith(".json")) return Object.hasOwn(JSON.parse(content).rules ?? {}, name);
  return content.includes(`test(${JSON.stringify(name)}`);
}

const DEFAULT_ENTRY_PHRASES = [
  /(?:poteto-mode|pstack).*(?:標準|既定)の?入口/u,
  /(?:標準|既定)の?入口.*(?:poteto-mode|pstack)/u,
  /入口(?:は|\s*\|)\s*\[?`?poteto-mode/u,
  /(?:通常|すべて)の開発は[、\s]*`?poteto-mode`?\s*(?:が|で|から|を(?!使わない))/u,
  /\/poteto-mode\s+HIRANO-/u,
];
const REJECTS_DEFAULT_ENTRY = /入口(?:ではない|とせず|にしない|から外)/u;

function defaultEntryLines(content) {
  return content.split("\n").filter((line) => line.split("。").some((sentence) => !REJECTS_DEFAULT_ENTRY.test(sentence) && DEFAULT_ENTRY_PHRASES.some((phrase) => phrase.test(sentence))));
}

test("要件 v0.6 は不変の過去基準点として、main から変わっていない", () => {
  const directory = "docs/requirements/v0.6";
  const message = `${directory} は変更しない。改訂は docs/requirements/v0.7/ で行う。`;
  assert.ok(git(["ls-files", "--", directory]).trim().length > 0, `${directory} が見つからない`);
  assert.equal(spawnSync("git", ["diff", "--quiet", mergeBase(), "--", directory], { cwd: root }).status, 0, message);
  assert.equal(spawnSync("git", ["diff", "--quiet", "--", directory], { cwd: root }).status, 0, message);
});

test("秘密情報を置く .env と .dev.vars は無視され、例のファイルだけが追跡される", () => {
  const secretLike = /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.dev\.vars(?:\.[^/]*)?)$/u;
  const tracked = git(["ls-files", "-z"]).split("\0").filter((file) => secretLike.test(file));
  assert.deepEqual(tracked.filter((file) => !file.endsWith(".example")), [], "鍵の値は .env 系に置き、コミットしない。共有するキー名だけ .env.example に書く。");
  for (const file of [".env", ".env.local", "apps/api/.dev.vars", "apps/api/.dev.vars.production"]) {
    assert.equal(spawnSync("git", ["check-ignore", "-q", file], { cwd: root }).status, 0, `${file} が .gitignore で無視されていない`);
  }
  for (const file of [".env.example", "apps/api/.dev.vars.example"]) {
    assert.equal(spawnSync("git", ["check-ignore", "-q", file], { cwd: root }).status, 1, `${file} は追跡できる必要がある`);
  }
});

test("harness-baseline.json の増加を検出し、新しく採用したルールと書き換えは許す", () => {
  const previous = { adopted: ["a"], a: { "x.ts": 2, "y.ts": { foo: 1, bar: 1 } } };
  assert.deepEqual(baselineGrowth(previous, { adopted: ["a"], a: { "x.ts": 1, "y.ts": { baz: 2 } } }), []);
  assert.deepEqual(baselineGrowth(previous, { adopted: ["a", "b"], a: {}, b: { "x.ts": 4 } }), []);
  assert.deepEqual(baselineGrowth(previous, { a: { "x.ts": 3 } }), ["a x.ts: 2 → 3"]);
  assert.deepEqual(baselineGrowth(previous, { a: { "z.ts": 1 } }), ["a z.ts: 0 → 1"]);
  assert.deepEqual(baselineGrowth(previous, { adopted: ["a"], b: { "x.ts": 1 } }), ["b x.ts: 0 → 1"]);
  assert.deepEqual(baselineGrowth(previous, { a: { "y.ts": { foo: 3 } } }), ["a y.ts: 2 → 3"]);
});

test("harness-baseline.json は main より増えない", () => {
  const previous = JSON.parse(git(["show", `${mergeBase()}:harness-baseline.json`]));
  const next = JSON.parse(read("harness-baseline.json"));
  assert.deepEqual(baselineGrowth(previous, next), [], "違反は baseline に足さず直す。直したら node scripts/harness-check.mjs --prune で上限を下げる。");
});

test("AGENTS.md の文はすべて判断として登録され、消した主張は検査か出典に移っている", () => {
  const ledger = JSON.parse(read(CLAIMS));
  const agents = read(ledger.document);
  assert.ok(Buffer.byteLength(agents) <= ledger.maxBytes, `${ledger.document} は ${ledger.maxBytes} バイト以下に保つ。機械化できる規則は検査へ移す。`);
  const ids = new Set();
  for (const claim of ledger.claims) {
    assert.ok(CLASSES.has(claim.class), `${claim.id}: 分類 ${claim.class} は judgment・enforced・restates のどれか`);
    assert.equal(ids.has(claim.id), false, `重複した ID ${claim.id}`);
    ids.add(claim.id);
    if (claim.class === "judgment") continue;
    assert.equal(agents.includes(claim.removedText), false, `${claim.id}: 消した文「${claim.removedText}」が ${ledger.document} に戻っている`);
    if (claim.class === "enforced") {
      assert.ok(claim.enforcedBy.length > 0, claim.id);
      for (const reference of claim.enforcedBy) assert.ok(enforcementExists(reference), `${claim.id}: 検査 ${reference} が見つからない`);
    } else {
      assert.ok(existsSync(path.join(root, claim.source)), `${claim.id}: 出典 ${claim.source} が見つからない`);
      assert.ok(read(claim.source).includes(claim.sourceAnchor), `${claim.id}: 出典 ${claim.source} に「${claim.sourceAnchor}」が無い`);
    }
  }
  const registered = ledger.claims.filter((claim) => claim.class === "judgment").map((claim) => claim.text);
  const statements = agents.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#"));
  const unregistered = statements.filter((line) => !registered.includes(line));
  assert.deepEqual(unregistered, [], `${CLAIMS} に judgment として登録されていない文がある。検査で守れるならテストへ移して文を消す。`);
  assert.deepEqual(registered.filter((line) => !statements.includes(line)), [], `${CLAIMS} の judgment が ${ledger.document} に無い`);
});

test("poteto-mode を標準の入口とする文と、/poteto-mode で始まる依頼文を見分ける", () => {
  const lines = [
    "- 通常の開発は `.agents/skills/poteto-mode/SKILL.md` を標準入口とし、依頼に合うplaybookだけを選ぶ。",
    "この環境の開発の標準入口poteto-modeを使い、調査から実行検証まで進める。",
    "- 通常の開発は `poteto-mode` が依頼に対応するplaybookを選ぶ。必要な工程をタスクリストへ写す。",
    "| 開発の入口 | [poteto-mode](../.agents/skills/poteto-mode/SKILL.md) |",
    "pstack を既定の入口にする。",
    "現在の開発は Claude Code で行い、入口は [poteto-mode](../SKILL.md)。",
    "/poteto-mode HIRANO-N タイトル",
    "| `issue` | 1行目の `/poteto-mode HIRANO-123 題` になる |",
  ];
  assert.deepEqual(defaultEntryLines(lines.join("\n")), lines);
  assert.deepEqual(defaultEntryLines([
    "`poteto-mode` は、複数の PR にまたがる移行だけに使う。",
    "標準入口はAGENTS.mdから選ぶ。",
    "`poteto-mode` は標準入口ではない。",
    "通常の開発は、`poteto-mode` を使わない。",
    "通常の開発は受け入れ条件から直接始め、`poteto-mode` は3つの場面だけに使う。",
    "通常の開発は、受け入れ条件から直接始める。`poteto-mode` を使う場面は AGENTS.md が決める。",
    "HIRANO-N タイトル",
  ].join("\n")), []);
});

test("エージェント向けの文書に、poteto-mode を開発の入口とする既知の言い回しと、/poteto-mode で始まる依頼文が戻っていない", () => {
  const documents = git(["ls-files", "-z", "*.md"]).split("\0")
    .filter((file) => file !== "" && isAgentFacing(file) && file !== IMPORT_HISTORY);
  assert.ok(documents.includes("AGENTS.md") && documents.includes(".agents/skills/poteto-mode/SKILL.md"));
  const found = documents.flatMap((file) => defaultEntryLines(read(file)).map((line) => `${file}: ${line.slice(0, 80)}`));
  assert.deepEqual(found, [], "通常の開発はイシューの受け入れ条件から直接始める。poteto-mode を使う場面は AGENTS.md の「進め方」に従う。");
});

test("CLAUDE.md は AGENTS.md を読み込むだけで、内容を繰り返さない", () => {
  assert.equal(read("CLAUDE.md"), "@AGENTS.md\n");
});

test("棚卸しはエージェント向けの全文書を、常時読み込み・一覧・必要時に分けて数える", () => {
  const rows = collect(root);
  const files = new Set(rows.map((row) => row.file));
  for (const file of [...ALWAYS_LOADED, CLAIMS, ".agents/skills/poteto-mode/SKILL.md", "docs/requirements/v0.7/README.md"]) assert.ok(files.has(file), file);
  assert.deepEqual(rows.filter((row) => row.load === "always").map((row) => row.file), ["AGENTS.md", "CLAUDE.md"]);
  const listed = rows.filter((row) => row.load === "listed");
  assert.equal(listed.length, git(["ls-files", ".agents/skills/*/SKILL.md"]).trim().split("\n").length);
  assert.ok(listed.every((row) => row.descriptionBytes > 0 && row.reachable));
  assert.ok(rows.every((row) => !row.file.startsWith("apps/") && !row.file.startsWith("packages/")));
});
