import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FULL_CI_LABEL, HEAVY, HEAVY_JOBS, HEAVY_READ_PREFIXES, judgeResult, planHeavy, requiresHeavy } from "../scripts/ci-plan.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const script = path.join(repositoryRoot, "scripts/ci-plan.mjs");
const isolatedGitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

test("文書だけの変更は重いジョブを要らないとし、重いジョブが読む文書とコードの変更は要るとする", () => {
  assert.equal(requiresHeavy(["README.md", "docs/github.md", "docs/requirements/v0.7/README.md", "AGENTS.md", "CLAUDE.md"]), false);
  assert.equal(requiresHeavy(["docs/requirements/v0.7/04-api-contract.yaml", "docs/NOTES.MD"]), false);
  for (const file of [
    "apps/api/src/index.ts",
    ".github/workflows/ci.yml",
    "package.json",
    "apps/api/README.md",
    "packages/db/tests/fixtures/sample.md",
    "docs/harness/state-charts/invitation.md",
    "docs/harness/feature-map.json",
    ".agents/skills/verify/features/home.md",
    ".claude/skills/verify/SKILL.md",
  ]) {
    assert.equal(requiresHeavy(["docs/github.md", file]), true, file);
  }
});

test("変更ファイルが分からないときは重いジョブを要るとする", () => {
  assert.equal(requiresHeavy([]), true);
});

test("重いジョブは要るときに限り、ready_for_review か full-ci ラベルで動かす", () => {
  const code = ["apps/api/src/index.ts"];
  assert.equal(planHeavy({ changedFiles: code, action: "synchronize", labels: [] }), HEAVY.deferred);
  assert.equal(planHeavy({ changedFiles: code, action: "opened", labels: ["bug"] }), HEAVY.deferred);
  assert.equal(planHeavy({ changedFiles: code, action: "ready_for_review", labels: [] }), HEAVY.run);
  assert.equal(planHeavy({ changedFiles: code, action: "synchronize", labels: [FULL_CI_LABEL] }), HEAVY.run);
  assert.equal(planHeavy({ changedFiles: code, action: "labeled", labels: ["bug", FULL_CI_LABEL] }), HEAVY.run);
  assert.equal(planHeavy({ changedFiles: ["docs/github.md"], action: "ready_for_review", labels: [FULL_CI_LABEL] }), HEAVY.none);
});

async function sourceFiles(directory) {
  const entries = await readdir(path.join(repositoryRoot, directory), { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /\.(?:m?[jt]sx?|jsonc?)$/u.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.split(path.sep).some((part) => part === "node_modules" || part === "dist" || part === "build" || part === "tmp"));
}

const HEAVY_SOURCE_ROOTS = ["apps/api", "apps/client", "packages/contracts", "packages/db", "packages/features", ".agents/skills/verify/scenarios"];
const HEAVY_ENTRY_SCRIPTS = ["scripts/feature-map.mjs", "scripts/verify-app.mjs", "scripts/cloudflare-dev.mjs", "scripts/test-floor.mjs"];
const GUIDANCE_TEXT_REFERENCES = {
  "scripts/verify-app.mjs": ["docs/github.md"],
  "scripts/test-floor.mjs": ["docs/verification.md"],
};

test("重いジョブの試験・アプリ・設定・入口スクリプトが文字列で参照する docs/ のパスは、どれも文書扱いから外してある", async () => {
  const filesByRoot = await Promise.all(HEAVY_SOURCE_ROOTS.map(sourceFiles));
  HEAVY_SOURCE_ROOTS.forEach((root, index) => assert.ok(filesByRoot[index].length > 0, `${root} に走査するファイルがない`));
  const files = [...filesByRoot.flat(), ...HEAVY_ENTRY_SCRIPTS.map((file) => path.join(repositoryRoot, file))];
  const references = [];
  for (const file of files) {
    const relative = path.relative(repositoryRoot, file);
    for (const [, reference] of (await readFile(file, "utf8")).matchAll(/["'`][^"'`\n]*?(docs\/[^"'`\s]+)/gu)) {
      if (!(GUIDANCE_TEXT_REFERENCES[relative] ?? []).includes(reference)) references.push({ file: relative, reference });
    }
  }
  assert.ok(references.some(({ reference }) => reference.startsWith("docs/harness/state-charts/")), "API tests が読む状態遷移図の参照を見つける");
  for (const { file, reference } of references) {
    assert.ok(HEAVY_READ_PREFIXES.some((prefix) => reference.startsWith(prefix)), `${file} が ${reference} を参照している。HEAVY_READ_PREFIXES に足す`);
  }
});

const success = { result: "success" };
const skipped = { result: "skipped" };
const heavySuccess = { "test-api": success, "test-db": success, drive: success };
const heavySkipped = { "test-api": skipped, "test-db": skipped, drive: skipped };

test("重いジョブが要るのに動かさなかったら、CI result は full-ci ラベルを求めて失敗する", () => {
  const problems = judgeResult({ needs: { plan: success, check: success, ...heavySkipped }, heavy: HEAVY.deferred });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /full-ci/u);
});

test("重いジョブを動かしたときは、全部が成功したときだけ CI result が成功する", () => {
  assert.deepEqual(judgeResult({ needs: { plan: success, check: success, ...heavySuccess }, heavy: HEAVY.run }), []);
  for (const [job, result] of [["test-api", "failure"], ["test-db", "cancelled"], ["drive", "skipped"]]) {
    const problems = judgeResult({ needs: { plan: success, check: success, ...heavySuccess, [job]: { result } }, heavy: HEAVY.run });
    assert.deepEqual(problems, [`${job}: ${result}`]);
  }
});

test("文書だけの変更は、軽いジョブが成功すれば重いジョブなしで CI result が成功する", () => {
  assert.deepEqual(judgeResult({ needs: { plan: success, check: success, ...heavySkipped }, heavy: HEAVY.none }), []);
  assert.deepEqual(judgeResult({ needs: { plan: success, check: { result: "failure" }, ...heavySkipped }, heavy: HEAVY.none }), ["check: failure"]);
});

test("計画と違って重いジョブが動いたら失敗にする", () => {
  assert.equal(judgeResult({ needs: { plan: success, check: success, ...heavySuccess }, heavy: HEAVY.none }).length, HEAVY_JOBS.length);
  assert.equal(judgeResult({ needs: { plan: success, check: success, ...heavySuccess }, heavy: HEAVY.deferred }).length, HEAVY_JOBS.length + 1);
});

test("重いジョブが全部成功しても、check が失敗していれば CI result は失敗する", () => {
  assert.deepEqual(judgeResult({ needs: { plan: success, check: { result: "failure" }, ...heavySuccess }, heavy: HEAVY.run }), ["check: failure"]);
});

test("plan が失敗したか出力が不正なら、その理由だけを出して失敗する", () => {
  assert.deepEqual(judgeResult({ needs: { plan: { result: "failure" }, check: success, ...heavySkipped }, heavy: "" }), ["plan: failure"]);
  assert.deepEqual(judgeResult({ needs: { plan: success, check: success, ...heavySkipped }, heavy: "" }), ["plan の出力 heavy が不正: "]);
});

test("plan・check と needs のほかのジョブには成功を求め、判定対象が欠けていたら失敗にする", () => {
  assert.deepEqual(judgeResult({ needs: { plan: success, check: success, ...heavySkipped, extra: { result: "failure" } }, heavy: HEAVY.none }), ["extra: failure"]);
  assert.ok(judgeResult({ needs: { plan: success, check: success }, heavy: HEAVY.run }).includes("test-api: missing"));
  assert.deepEqual(judgeResult({ needs: { plan: success, ...heavySkipped }, heavy: HEAVY.none }), ["check: missing"]);
});

async function withRepository(callback) {
  const directory = await mkdtemp(path.join(tmpdir(), "ci-plan-"));
  const repository = path.join(directory, "repository");
  const git = (...args) => execFileSync("git", args, { cwd: repository, encoding: "utf8", env: isolatedGitEnv });
  const commit = async (files, message) => {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(repository, file)), { recursive: true });
      await writeFile(path.join(repository, file), content);
    }
    git("add", ".");
    git("commit", "--quiet", "-m", message);
  };
  const runPlan = async ({ action = "synchronize", labels = [] } = {}) => {
    const eventPath = path.join(directory, "event.json");
    const outputPath = path.join(directory, "output.txt");
    await writeFile(eventPath, JSON.stringify({ action, pull_request: { labels: labels.map((name) => ({ name })) } }));
    await writeFile(outputPath, "");
    execFileSync(process.execPath, [script, "plan"], {
      cwd: repository,
      env: { ...isolatedGitEnv, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath },
    });
    return readFile(outputPath, "utf8");
  };
  try {
    await mkdir(repository);
    git("init", "--quiet", "--initial-branch=main");
    git("config", "user.email", "ci@example.invalid");
    git("config", "user.name", "ci");
    await commit({ "a.txt": "a\n" }, "base");
    await callback({ git, commit, runPlan });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("plan はマージコミットの第1親との差分（PR 全体の差分）とイベントから GITHUB_OUTPUT に書き出す", async () => {
  await withRepository(async ({ commit, runPlan }) => {
    await commit({ "notes.md": "n\n" }, "docs");
    assert.equal(await runPlan({ labels: [FULL_CI_LABEL] }), "heavy=none\n");
    await commit({ "a.txt": "b\n" }, "code");
    assert.equal(await runPlan({ labels: [FULL_CI_LABEL] }), "heavy=run\n");
    assert.equal(await runPlan(), "heavy=deferred\n");
  });
});

test("plan は移動元も変更として数え、重いジョブが読む文書を docs/harness の外へ移す変更を文書だけと見なさない", async () => {
  await withRepository(async ({ git, commit, runPlan }) => {
    await commit({ "docs/harness/state-charts/invitation.md": "stateDiagram-v2\n  [*] --> Pending\n" }, "chart");
    git("mv", "docs/harness/state-charts/invitation.md", "docs/invitation.md");
    git("commit", "--quiet", "-m", "move");
    assert.equal(await runPlan(), "heavy=deferred\n");
  });
});

test("plan は日本語のファイル名もそのまま判定する", async () => {
  await withRepository(async ({ commit, runPlan }) => {
    await commit({ "メモ.md": "m\n" }, "japanese");
    assert.equal(await runPlan(), "heavy=none\n");
  });
});

test("result は needs の JSON を読み、問題があれば理由を出して終了コード 1 で終わる", () => {
  const run = (needs, heavy) => {
    try {
      execFileSync(process.execPath, [script, "result"], {
        env: { ...process.env, CI_NEEDS: JSON.stringify(needs), CI_HEAVY: heavy },
        encoding: "utf8",
        stdio: "pipe",
      });
      return { status: 0, stderr: "" };
    } catch (error) {
      return { status: error.status, stderr: error.stderr };
    }
  };
  assert.equal(run({ plan: success, check: success, ...heavySuccess }, HEAVY.run).status, 0);
  const deferred = run({ plan: success, check: success, ...heavySkipped }, HEAVY.deferred);
  assert.equal(deferred.status, 1);
  assert.match(deferred.stderr, /full-ci/u);
  assert.equal(run({ plan: success, check: success, ...heavySkipped }, "").status, 1);
});
