import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";
import { HOOKS_PATH, installHooks } from "../scripts/install-git-hooks.mjs";
import { PRE_PUSH_CHECKS, guardProtectedRefs, protectedPushes, runChecks } from "../scripts/pre-push.mjs";

const root = new URL("../", import.meta.url);

function recorder(statuses) {
  const calls = [];
  const execute = (command, args) => {
    calls.push([command, ...args].join(" "));
    return statuses[calls.length - 1] ?? 0;
  };
  return { calls, execute };
}

test("push 前の検査は速い6つだけで、全体の試験と build は含めない", () => {
  assert.deepEqual(PRE_PUSH_CHECKS.map((check) => check.join(" ")), ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "node scripts/mistakes-check.mjs", "pnpm typecheck", "pnpm check:banned-global"]);
  for (const check of PRE_PUSH_CHECKS) assert.doesNotMatch(check.join(" "), /\b(test|build|verify)\b/u);
});

test("すべて通れば 0 を返し、所要時間を1行で出す", () => {
  const { calls, execute } = recorder([0, 0, 0, 0, 0, 0]);
  const lines = [];
  let clock = 0;
  const code = runChecks({ execute, log: (line) => lines.push(line), now: () => (clock += 1500) });
  assert.equal(code, 0);
  assert.deepEqual(calls, ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "node scripts/mistakes-check.mjs", "pnpm typecheck", "pnpm check:banned-global"]);
  assert.equal(lines.at(-1), "pre-push: 6件の検査が通った（1.5秒）");
});

test("最初に失敗した検査で止まり、残りを走らせずに 1 を返す", () => {
  const { calls, execute } = recorder([0, 0, 1]);
  const lines = [];
  const code = runChecks({ execute, log: (line) => lines.push(line) });
  assert.equal(code, 1);
  assert.deepEqual(calls, ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness"]);
  assert.match(lines.at(-1), /^pre-push: 失敗 pnpm check:harness（終了コード 1）/u);
});

function fakeGit(hooksPath, { inside = true, setStatus = 0 } = {}) {
  const writes = [];
  const git = (args) => {
    if (args[0] === "rev-parse") return { status: inside ? 0 : 128, stdout: inside ? "true" : "" };
    if (args.includes("--get")) {
      assert.equal(args.includes("--local"), false, "既存の設定はグローバルも含めて読む");
      return { status: hooksPath ? 0 : 1, stdout: hooksPath };
    }
    writes.push(args);
    return { status: setStatus, stdout: "" };
  };
  return { git, writes };
}

test("install は core.hooksPath が未設定のときだけ .githooks にする", () => {
  const unset = fakeGit("");
  assert.equal(installHooks({ env: {}, git: unset.git, log: () => {} }), "installed");
  assert.deepEqual(unset.writes, [["config", "--local", "core.hooksPath", HOOKS_PATH]]);

  const same = fakeGit(HOOKS_PATH);
  assert.equal(installHooks({ env: {}, git: same.git, log: () => {} }), "unchanged");
  assert.deepEqual(same.writes, []);

  const custom = fakeGit(".husky");
  const lines = [];
  assert.equal(installHooks({ env: {}, git: custom.git, log: (line) => lines.push(line) }), "kept-custom");
  assert.deepEqual(custom.writes, []);
  assert.match(lines[0], /\.husky のまま/u);

  const global = fakeGit("/home/me/.config/git/hooks");
  assert.equal(installHooks({ env: {}, git: global.git, log: () => {} }), "kept-custom");
  assert.deepEqual(global.writes, []);
});

test("install は CI と git の外では何もしない。設定に失敗したら止まる", () => {
  const ci = fakeGit("");
  assert.equal(installHooks({ env: { CI: "true" }, git: ci.git, log: () => {} }), "skipped-ci");
  assert.deepEqual(ci.writes, []);
  const outside = fakeGit("", { inside: false });
  assert.equal(installHooks({ env: {}, git: outside.git, log: () => {} }), "skipped-no-git");
  assert.deepEqual(outside.writes, []);
  assert.throws(() => installHooks({ env: {}, git: fakeGit("", { setStatus: 1 }).git, log: () => {} }), /core\.hooksPath/u);
});

test("フックは実行可能で、検査スクリプトを呼び、pnpm install で有効になる", async () => {
  const hook = new URL(".githooks/pre-push", root);
  assert.equal((await stat(hook)).mode & 0o111, 0o111);
  assert.equal(await readFile(hook, "utf8"), "#!/bin/sh\nexec node scripts/pre-push.mjs --refs-from-stdin\n");
  const scripts = JSON.parse(await readFile(new URL("package.json", root), "utf8")).scripts;
  assert.equal(scripts.prepare, "node scripts/install-git-hooks.mjs");
  assert.equal(scripts["check:pre-push"], "node scripts/pre-push.mjs");
});

test("main への push は検査を走らせる前に拒否する", () => {
  const sha = "a".repeat(40);
  const zero = "0".repeat(40);
  const lines = [];
  const toMain = `refs/heads/topic ${sha} refs/heads/main ${zero}\n`;
  assert.deepEqual(protectedPushes(toMain), ["refs/heads/main"]);
  assert.equal(guardProtectedRefs(toMain, { log: (line) => lines.push(line) }), 1);
  assert.match(lines.at(-1), /refs\/heads\/main へは直接 push しない/u);
  const toTopic = `refs/heads/topic ${sha} refs/heads/codex/issue-1-x ${zero}\nrefs/heads/main ${sha} refs/heads/mainline ${zero}\n`;
  assert.deepEqual(protectedPushes(toTopic), []);
  assert.equal(guardProtectedRefs(toTopic, { log: (line) => lines.push(line) }), 0);
  assert.equal(guardProtectedRefs(""), 0);
});
