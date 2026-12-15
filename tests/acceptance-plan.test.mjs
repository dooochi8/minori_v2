import assert from "node:assert/strict";
import test from "node:test";

import { importersOf, parseArgs, parseCriteria, parseNameStatus, planAcceptance, renderPlan, run } from "../scripts/acceptance-plan.mjs";

const screens = [
  { id: "home", module: "apps/client/app/routes/home.tsx", components: ["apps/client/app/home-favorites/components.tsx"], sharedComponents: ["apps/client/app/app-shell.tsx"] },
  { id: "mail", module: "apps/client/app/routes/mail.tsx", components: ["apps/client/app/mail-compose/components.tsx"], sharedComponents: ["apps/client/app/app-shell.tsx"] },
  { id: "login", module: "apps/client/app/routes/login.tsx", components: [], sharedComponents: [] },
];

const scenarios = [
  { name: "home-favorites", feature: "home-shell", screens: ["home"] },
  { name: "ai-mail-generate", feature: "ai-compose", screens: ["mail"] },
  { name: "ai-mail-order", feature: "ai-compose", screens: ["mail"] },
  { name: "auth-consent", feature: "auth", screens: ["login", "home"] },
  { name: "screens-smoke", feature: "screens", screens: [] },
];

const changed = (...files) => files.map((file) => ({ file, deleted: false }));

test("画面のファイルを変えると、その画面を持つシナリオと screens-smoke を選ぶ", () => {
  const plan = planAcceptance({ changes: changed("apps/client/app/mail-compose/components.tsx"), screens, scenarios });
  assert.deepEqual(plan.affectedScreens, ["mail"]);
  assert.deepEqual(plan.scenarios.map((scenario) => scenario.name), ["ai-mail-generate", "ai-mail-order", "screens-smoke"]);
  assert.deepEqual(plan.scenarios[0].reasons, ["画面 mail"]);
  assert.equal(plan.localSuite, false);
});

test("画面のファイルでない .ts は、import をたどって届いた画面のシナリオを選ぶ", () => {
  const importers = importersOf(new Map([
    ["apps/client/app/mail-compose/components.tsx", 'import { useDraft } from "../text-generation/hooks.js";\n'],
    ["apps/client/app/text-generation/hooks.ts", 'import { readStored } from "../platform/web-storage";\n'],
    ["apps/client/app/platform/web-storage.ts", "export const readStored = 1;\n"],
  ]));
  const plan = planAcceptance({ changes: changed("apps/client/app/platform/web-storage.ts"), screens, scenarios, importers });
  assert.deepEqual(plan.affectedScreens, ["mail"]);
  assert.equal(plan.localSuite, false);
});

test("root.tsx に届く変更は全画面、どの画面にも届かない client の変更は一括にする", () => {
  const importers = importersOf(new Map([
    ["apps/client/app/root.tsx", 'import { Intro } from "./launch-intro/hooks";\n'],
    ["apps/client/app/launch-intro/hooks.ts", ""],
  ]));
  const viaRoot = planAcceptance({ changes: changed("apps/client/app/launch-intro/hooks.ts"), screens, scenarios, importers });
  assert.deepEqual(viaRoot.affectedScreens, ["home", "login", "mail"]);

  const orphan = planAcceptance({ changes: changed("apps/client/app/orphan.ts"), screens, scenarios });
  assert.equal(orphan.localSuite, true);
  assert.deepEqual(orphan.suiteReasons, ["画面を特定できない client の変更がある"]);
  assert.deepEqual(orphan.scenarios.map((scenario) => scenario.name), ["screens-smoke"]);
});

test("削除した client のファイルは一括の理由にしない", () => {
  const plan = planAcceptance({ changes: [{ file: "apps/client/app/nurie-compose/navigation-guard.tsx", deleted: true }], screens, scenarios });
  assert.equal(plan.localSuite, false);
  assert.equal(plan.files[0].category, "removed");
  assert.deepEqual(plan.scenarios.map((scenario) => scenario.name), ["screens-smoke"]);
});

test("シナリオ・レシピ・検証ドライバの変更から選ぶ", () => {
  const plan = planAcceptance({
    changes: changed(".agents/skills/verify/scenarios/home-favorites.mjs", ".agents/skills/verify/features/auth.md", ".agents/skills/verify/scenarios/gone.mjs"),
    screens,
    scenarios,
  });
  assert.deepEqual(plan.scenarios.map((scenario) => [scenario.name, scenario.reasons]), [["auth-consent", ["レシピ auth"]], ["home-favorites", ["シナリオを変更"]]]);
  assert.deepEqual(plan.missingScenarios, ["gone"]);
  assert.equal(plan.localSuite, false);

  const driver = planAcceptance({ changes: changed("scripts/verify-app.mjs"), screens, scenarios });
  assert.deepEqual(driver.suiteReasons, ["検証ドライバの変更がある"]);
});

test("API だけの変更は手元のシナリオを選ばず、その旨を出す。docs だけなら画面に出ない", () => {
  const server = planAcceptance({ changes: changed("apps/api/src/domain/usage/index.ts", "packages/db/src/schema.ts"), screens, scenarios });
  assert.deepEqual(server.scenarios, []);
  assert.equal(server.serverOnly, true);
  assert.match(renderPlan({ head: "abc", mergeBase: "def", base: "origin/main", plan: server, criteria: null }), /API・共通パッケージだけの変更/u);

  const docs = planAcceptance({ changes: changed("docs/verification.md"), screens, scenarios });
  assert.equal(docs.serverOnly, false);
  assert.match(renderPlan({ head: "abc", mergeBase: "def", base: "origin/main", plan: docs, criteria: null }), /画面に出る変更がない/u);
});

test("選んだシナリオが15本を超えたら一括にする", () => {
  const many = Array.from({ length: 16 }, (_, index) => ({ name: `mail-${String(index).padStart(2, "0")}`, feature: "ai-compose", screens: ["mail"] }));
  const plan = planAcceptance({ changes: changed("apps/client/app/routes/mail.tsx"), screens, scenarios: many });
  assert.deepEqual(plan.suiteReasons, ["手元で回すシナリオが 15 本を超える"]);
  assert.match(renderPlan({ head: "abc", mergeBase: "def", base: "origin/main", plan, criteria: null }), /`pnpm drive:ci`/u);
});

test("完了条件・受け入れ条件の見出しの下の箇条書きだけを条件にする", () => {
  const body = [
    "## 目的", "- 目的の行は条件にしない",
    "## 完了条件", "- [ ] 悪例で失敗する", "* [x] verify が通る", "1. 番号つきの行",
    "### 対象外", "- 対象外の行",
    "## 受け入れ条件", "- 画面に | を含む行",
  ].join("\n");
  assert.deepEqual(parseCriteria(body), ["悪例で失敗する", "verify が通る", "番号つきの行", "画面に | を含む行"]);
  assert.deepEqual(parseCriteria("## 背景\n- なし\n"), []);
});

test("判定表と手元のコマンドを出す", () => {
  const plan = planAcceptance({ changes: changed("apps/client/app/routes/login.tsx"), screens, scenarios });
  const text = renderPlan({ head: "abc123", mergeBase: "def456", base: "origin/main", plan, criteria: ["A | B", "C"] });
  assert.match(text, /- 対象コミット: `abc123`/u);
  assert.match(text, /node scripts\/verify-app\.mjs launch --synthetic/u);
  assert.match(text, /seed-user --verified --garden 検証ひまわり園 --role owner/u);
  assert.match(text, /node scripts\/verify-app\.mjs run auth-consent/u);
  assert.match(text, /\| 1 \| A \\\| B \|  \| 未判定 \|/u);
  assert.match(renderPlan({ head: "a", mergeBase: "b", base: "origin/main", plan, criteria: [] }), /箇条書きがない/u);
});

test("git の name-status を読み、改名は新しいパス、削除は deleted にする", () => {
  assert.deepEqual(parseNameStatus("M\ta.ts\nR087\told.tsx\tnew.tsx\nD\tgone.tsx\n"), [
    { file: "a.ts", deleted: false },
    { file: "new.tsx", deleted: false },
    { file: "gone.tsx", deleted: true },
  ]);
});

test("引数の誤りを拒む", () => {
  assert.deepEqual(parseArgs([]), { base: "origin/main", criteria: null, json: false });
  assert.throws(() => parseArgs(["--base"]), /--base に値がない/u);
  assert.throws(() => parseArgs(["--criteria", "--json"]), /--criteria に値がない/u);
  assert.throws(() => parseArgs(["--head", "x"]), /知らない引数/u);
});

function fakeGit({ dirty = "", mergeBase = "base000" } = {}) {
  return (args) => {
    if (args[0] === "status") return dirty;
    if (args[0] === "merge-base") {
      if (mergeBase === null) throw new Error("unknown revision");
      return mergeBase;
    }
    if (args[0] === "rev-parse") return "head111";
    if (args[0] === "diff") return "M\tapps/client/app/routes/mail.tsx";
    throw new Error(`想定外の git ${args.join(" ")}`);
  };
}

const injected = { loadScreens: async () => screens, scenarios: async () => scenarios, clientSources: async () => new Map() };

test("コミットしていない変更や merge-base が取れないときは理由を出して止まる", async () => {
  await assert.rejects(run([], { ...injected, git: fakeGit({ dirty: " M a.ts" }), log: () => {} }), /コミットしていない変更がある/u);
  await assert.rejects(run([], { ...injected, git: fakeGit({ mergeBase: null }), log: () => {} }), /git fetch origin main/u);
});

test("対象コミットの計画と受け入れ条件を JSON で出す", async () => {
  const out = [];
  const code = await run(["--json", "--criteria", "issue.md"], {
    ...injected,
    git: fakeGit(),
    log: (line) => out.push(line),
    readText: async () => "## 完了条件\n- メールを生成できる\n",
  });
  assert.equal(code, 0);
  const result = JSON.parse(out.join("\n"));
  assert.equal(result.head, "head111");
  assert.equal(result.mergeBase, "base000");
  assert.deepEqual(result.scenarios.map((scenario) => scenario.name), ["ai-mail-generate", "ai-mail-order", "screens-smoke"]);
  assert.deepEqual(result.criteria, ["メールを生成できる"]);
});
