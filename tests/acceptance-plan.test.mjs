import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { parseArgs, parseBlobs, parseCriteria, parseNameStatus, planAcceptance, renderPlan, requiredCriteria, run, scenarioMeta } from "../scripts/acceptance-plan.mjs";

const screens = [
  { id: "home", module: "apps/client/app/routes/home.tsx" },
  { id: "mail", module: "apps/client/app/routes/mail.tsx" },
  { id: "login", module: "apps/client/app/routes/login.tsx" },
];

const scenarios = [
  { name: "home-favorites", feature: "home-shell", screens: ["home"] },
  { name: "ai-mail-generate", feature: "ai-compose", screens: ["mail"] },
  { name: "ai-mail-order", feature: "ai-compose", screens: ["mail"] },
  { name: "auth-consent", feature: "auth", screens: ["login", "home"] },
  { name: "button-press", feature: "home-shell", screens: ["login"] },
  { name: "screens-smoke", feature: "screens", screens: [] },
  { name: "layout-reflow", feature: "screens", screens: [] },
];

const sources = new Map([
  ["apps/client/app/root.tsx", 'import "./styles.css";\nimport { Intro } from "./launch-intro/hooks";\n'],
  ["apps/client/app/styles.css", '@import "./mail-compose/styles.css";\n'],
  ["apps/client/app/mail-compose/styles.css", ".mail {}\n"],
  ["apps/client/app/launch-intro/hooks.ts", ""],
  ["apps/client/app/routes/home.tsx", 'import { Favorites } from "../home-favorites/components";\n'],
  ["apps/client/app/home-favorites/components.tsx", ""],
  ["apps/client/app/routes/mail.tsx", 'import { Compose } from "../mail-compose/components";\n'],
  ["apps/client/app/mail-compose/components.tsx", 'import { useDraft } from "../text-generation/hooks.js";\nexport { Hint } from "./hint";\n'],
  ["apps/client/app/mail-compose/hint.tsx", ""],
  ["apps/client/app/text-generation/hooks.ts", 'import { readStored } from "../platform/web-storage";\nimport { isRecord } from "@minori/features";\n'],
  ["apps/client/app/platform/web-storage.ts", ""],
  ["apps/client/app/routes/login.tsx", ""],
  ["apps/client/app/orphan.ts", ""],
  [".agents/skills/verify/scenarios/button-press.mjs", 'import { pressed } from "./support/press.mjs";\n'],
  [".agents/skills/verify/scenarios/home-favorites.mjs", ""],
  [".agents/skills/verify/scenarios/support/press.mjs", ""],
  ["scripts/verify-app.mjs", 'import { dev } from "./cloudflare-dev.mjs";\n'],
  ["scripts/cloudflare-dev.mjs", ""],
  ["scripts/other.mjs", ""],
]);

const changed = (...files) => files.map((file) => ({ file, deleted: false }));
const plan = (...files) => planAcceptance({ changes: changed(...files), screens, scenarios, sources });
const names = (result) => result.scenarios.map((scenario) => scenario.name);
const render = (result, criteria = null) => renderPlan({ head: "abc123", mergeBase: "def456", base: "origin/main", plan: result, criteria });

test("画面のファイルを変えると、その画面を持つシナリオと全画面を見るシナリオを選ぶ", () => {
  const result = plan("apps/client/app/mail-compose/components.tsx");
  assert.equal(result.kind, "scenarios");
  assert.deepEqual(result.affectedScreens, ["mail"]);
  assert.deepEqual(names(result), ["ai-mail-generate", "ai-mail-order", "layout-reflow", "screens-smoke"]);
  assert.deepEqual(result.scenarios[0].reasons, ["画面 mail"]);
  assert.deepEqual(result.scenarios[2].reasons, ["全画面を見るシナリオ"]);
});

test("import・.js 付きの import・再 export をたどって画面に届く", () => {
  assert.deepEqual(plan("apps/client/app/platform/web-storage.ts").affectedScreens, ["mail"]);
  assert.deepEqual(plan("apps/client/app/mail-compose/hint.tsx").affectedScreens, ["mail"]);
});

test("root.tsx に届く変更は全画面、CSS は @import と import をたどる", () => {
  assert.deepEqual(plan("apps/client/app/launch-intro/hooks.ts").affectedScreens, ["home", "login", "mail"]);
  assert.deepEqual(plan("apps/client/app/mail-compose/styles.css").affectedScreens, ["home", "login", "mail"]);
});

test("どの画面にも届かない client の変更は一括にし、計画の文と矛盾しない", () => {
  const result = plan("apps/client/app/orphan.ts");
  assert.equal(result.kind, "suite");
  assert.deepEqual(result.suiteReasons, ["画面を特定できない client の変更がある"]);
  const text = render(result);
  assert.match(text, /全シナリオを一括で回す（画面を特定できない client の変更がある）/u);
  assert.match(text, /pnpm drive:ci/u);
  assert.doesNotMatch(text, /なし。/u);
});

test("削除した client のファイルは一括の理由にしない", () => {
  const result = planAcceptance({ changes: [{ file: "apps/client/app/old-guard.tsx", deleted: true }], screens, scenarios, sources });
  assert.equal(result.kind, "scenarios");
  assert.deepEqual(names(result), ["layout-reflow", "screens-smoke"]);
});

test("シナリオの補助モジュールを変えると、それを import するシナリオを選ぶ", () => {
  const result = plan(".agents/skills/verify/scenarios/support/press.mjs");
  assert.deepEqual(result.scenarios.map((scenario) => [scenario.name, scenario.reasons]), [["button-press", ["press.mjs を import"]]]);
  assert.deepEqual(result.removedScenarios, []);
});

test("名前を変えたシナリオは、新しい名前を選び、古い名前を削除として出す", () => {
  const result = planAcceptance({ changes: parseNameStatus("R100\0.agents/skills/verify/scenarios/old-favorites.mjs\0.agents/skills/verify/scenarios/home-favorites.mjs\0"), screens, scenarios, sources });
  assert.deepEqual(names(result), ["home-favorites"]);
  assert.deepEqual(result.removedScenarios, ["old-favorites"]);
});

test("シナリオそのもの・レシピの変更、削除したシナリオ", () => {
  const result = planAcceptance({
    changes: [
      { file: ".agents/skills/verify/scenarios/home-favorites.mjs", deleted: false },
      { file: ".agents/skills/verify/features/auth.md", deleted: false },
      { file: ".agents/skills/verify/features/README.md", deleted: false },
      { file: ".agents/skills/verify/scenarios/gone.mjs", deleted: true },
    ],
    screens,
    scenarios,
    sources,
  });
  assert.deepEqual(result.scenarios.map((scenario) => [scenario.name, scenario.reasons]), [["auth-consent", ["レシピ auth"]], ["home-favorites", ["シナリオを変更"]]]);
  assert.deepEqual(result.files.map((entry) => entry.category), ["scenario", "recipe", "other", "scenario"]);
  assert.deepEqual(result.removedScenarios, ["gone"]);
  assert.match(render(result), /削除されたシナリオ: `gone`/u);
});

test("検証ドライバとその import 先の変更は一括にし、計画は一括だけを言う", () => {
  for (const file of ["scripts/verify-app.mjs", "scripts/cloudflare-dev.mjs"]) {
    const result = plan(file);
    assert.equal(result.kind, "suite", file);
    assert.deepEqual(result.suiteReasons, ["検証ドライバの変更がある"]);
    assert.doesNotMatch(render(result), /なし。/u);
  }
  assert.equal(plan("scripts/other.mjs").kind, "none");
});

test("client が import するパッケージの変更はその画面へ、ほかのパッケージと API は画面と対応づけない", () => {
  const used = plan("packages/features/src/index.ts");
  assert.equal(used.files[0].category, "package");
  assert.deepEqual(used.affectedScreens, ["mail"]);

  const unreached = planAcceptance({
    changes: changed("packages/contracts/src/index.ts"),
    screens,
    scenarios,
    sources: new Map([...sources, ["apps/client/app/entry.client.tsx", 'import { a } from "@minori/contracts";\n']]),
  });
  assert.equal(unreached.kind, "suite");
  assert.deepEqual(unreached.suiteReasons, ["画面を特定できない、client が使うパッケージの変更がある"]);

  const server = plan("apps/api/src/domain/usage/index.ts", "packages/db/src/schema.ts");
  assert.equal(server.kind, "server-only");
  assert.match(render(server), /API・共通パッケージだけの変更/u);
  assert.doesNotMatch(render(server), /```bash/u);

  const docs = plan("docs/verification.md");
  assert.equal(docs.kind, "none");
  assert.match(render(docs), /なし。画面に出る変更がない。/u);
});

test("選んだシナリオが20本を超えたら一括にする", () => {
  const many = Array.from({ length: 21 }, (_, index) => ({ name: `mail-${String(index).padStart(2, "0")}`, feature: "ai-compose", screens: ["mail"] }));
  const result = planAcceptance({ changes: changed("apps/client/app/routes/mail.tsx"), screens, scenarios: many, sources });
  assert.equal(result.kind, "suite");
  assert.deepEqual(result.suiteReasons, ["手元で回すシナリオが 20 本を超える"]);
});

test("条件の見出しの下の箇条書きを、小見出し・入れ子を含めて読み、コードブロックと折りたたみは読まない", () => {
  const body = [
    "## 目的", "- 目的の行は条件にしない",
    "## 完了条件", "- [ ] 悪例で失敗する", "  - 補足は親の行に含める", "* [x] verify が通る",
    "### 対象外", "- 小見出しの対象外は読まない",
    "### 画面", "1. 小見出しの下も条件",
    "```bash", "# コードの中の見出し", "- コードの中の行", "```", "- コードの後の条件",
    "## 対象外", "- 対象外の行",
    "## 受入条件", "- 画面に | を含む行",
    ">>> Agent notes", "- 折りたたみの中の行", ">>>", "- 折りたたみの後の条件",
  ].join("\n");
  assert.deepEqual(parseCriteria(body), ["悪例で失敗する / 補足は親の行に含める", "verify が通る", "小見出しの下も条件", "コードの後の条件", "画面に | を含む行", "折りたたみの後の条件"]);
  assert.deepEqual(parseCriteria("## 背景\n- なし\n"), []);
  assert.deepEqual(parseCriteria("## 完了条件の補足\n- 似た名前の見出しは読まない\n"), []);
  assert.deepEqual(parseCriteria(["## 完了条件", "````md", "```", "- 内側のコードブロックの後でも外側の中の行", "```", "````", "- コードブロックの後の条件"].join("\n")), ["コードブロックの後の条件"]);
});

test("判定表と、対象コミットで回すコマンドを出す", () => {
  const text = render(plan("apps/client/app/routes/login.tsx"), ["A | B", "C"]);
  for (const line of [
    "- 対象コミット: `abc123`",
    "git checkout --detach abc123",
    "node scripts/verify-app.mjs launch --synthetic",
    "node scripts/verify-app.mjs doctor",
    "seed-user --verified --garden 検証ひまわり園 --role owner",
    "node scripts/verify-app.mjs run auth-consent",
    "node scripts/verify-app.mjs run button-press",
    "cleanup --run-id <launch が出した runId>",
    "| 1 | A \\| B |  | 未判定 |",
  ]) assert.ok(text.includes(line), line);
  assert.throws(() => requiredCriteria("# イシュー\n\n本文だけ\n"), /見出しの下に数える箇条書きがない/u);
  assert.throws(() => requiredCriteria("## 受け入れ条件\n\n### 対象外\n\n- 画面は変えない\n"), /「対象外」の見出しの下と折りたたみの中は数えない/u);
  assert.deepEqual(requiredCriteria("## 受け入れ条件\n- 1行目\n"), ["1行目"]);
});

test("git の -z 出力を読み、改名は新しいパス、削除は deleted、空白や日本語のパスもそのまま", () => {
  assert.deepEqual(parseNameStatus("M\0a b.ts\0R087\0old.tsx\0画面.tsx\0D\0gone.tsx\0"), [
    { file: "a b.ts", deleted: false },
    { file: "old.tsx", deleted: true },
    { file: "画面.tsx", deleted: false },
    { file: "gone.tsx", deleted: true },
  ]);
  assert.deepEqual([...parseBlobs(Buffer.from("1111 blob 6\n画\na\n\n2222 blob 0\n\n"), ["a", "b"])], [["a", "画\na\n"], ["b", ""]]);
  assert.throws(() => parseBlobs(Buffer.from("x missing\n"), ["x"]), /x を読めない/u);
});

test("シナリオの feature と screens を読み、読めなければ名前つきで止まる", () => {
  assert.deepEqual(scenarioMeta("a", 'export const feature = "auth";\nexport const screens = ["login", "home"];\n'), { name: "a", feature: "auth", screens: ["login", "home"] });
  assert.throws(() => scenarioMeta("b", "export default 1;\n"), /シナリオ b の feature と screens を読めない/u);
});

test("引数の誤りを拒む", () => {
  assert.deepEqual(parseArgs([]), { base: "origin/main", head: "HEAD", criteria: null, json: false });
  assert.deepEqual(parseArgs(["--head", "abc", "--base", "abc^"]).head, "abc");
  assert.throws(() => parseArgs(["--base"]), /--base に値がない/u);
  assert.throws(() => parseArgs(["--criteria", "--json"]), /--criteria に値がない/u);
  assert.throws(() => parseArgs(["--hed", "x"]), /知らない引数/u);
});

const featureMap = JSON.stringify({ screens: screens.map((screen) => ({ ...screen, title: "t" })) });

function fakeGit({ mergeBase = "base000", diff = "M\0apps/client/app/routes/mail.tsx\0" } = {}) {
  const scenario = ".agents/skills/verify/scenarios/ai-mail-generate.mjs";
  const texts = new Map([
    ...[...sources].filter(([file]) => !file.startsWith(".agents/")),
    [scenario, 'export const feature = "ai-compose";\nexport const screens = ["mail"];\n'],
  ]);
  return {
    text: (args) => {
      if (args[0] === "rev-parse") return "head111\n";
      if (args[0] === "merge-base") {
        if (mergeBase === null) throw Object.assign(new Error("failed"), { stderr: "fatal: Not a valid object name nope" });
        return `${mergeBase}\n`;
      }
      if (args[0] === "diff") return diff;
      if (args[0] === "ls-tree") return `${[...texts.keys()].join("\0")}\0`;
      throw new Error(`想定外の git ${args.join(" ")}`);
    },
    blobs: (commit, requested) => new Map(requested.map((file) => [file, file === "docs/harness/feature-map.json" ? featureMap : texts.get(file)])),
  };
}

test("merge-base が取れない、差分が空のときは理由を出して止まる", async () => {
  await assert.rejects(run(["--base", "nope"], { git: fakeGit({ mergeBase: null }), log: () => {} }), /--base nope の merge-base を取れない.*fatal: Not a valid object name nope/u);
  await assert.rejects(run([], { git: fakeGit({ diff: "" }), log: () => {} }), /差分が空。マージ済みのコミットなら --base head111\^ を指定する/u);
});

test("対象コミットの中身から計画を作り、受け入れ条件と一緒に JSON で出す", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "acceptance-plan-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const issue = path.join(directory, "issue.md");
  await writeFile(issue, "## 完了条件\n- メールを生成できる\n");
  const out = [];
  const code = await run(["--json", "--head", "head111", "--criteria", issue], {
    git: fakeGit(),
    log: (line) => out.push(line),
  });
  assert.equal(code, 0);
  const result = JSON.parse(out.join("\n"));
  assert.equal(result.head, "head111");
  assert.equal(result.mergeBase, "base000");
  assert.deepEqual(result.affectedScreens, ["mail"]);
  assert.ok(result.scenarios.some((scenario) => scenario.name === "ai-mail-generate"));
  assert.deepEqual(result.criteria, ["メールを生成できる"]);
});
