import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FULL_CI_LABEL, HEAVY_JOBS, judgeResult, planRun, requiresHeavy } from "../scripts/ci-plan.mjs";

const script = fileURLToPath(new URL("../scripts/ci-plan.mjs", import.meta.url));

test("文書だけの変更は重いジョブを要らないとし、重いジョブが読む文書とコードの変更は要るとする", () => {
  assert.equal(requiresHeavy(["README.md", "docs/github.md", "docs/requirements/v0.7/README.md", "apps/api/README.md", "AGENTS.md", "CLAUDE.md"]), false);
  assert.equal(requiresHeavy(["docs/requirements/v0.7/04-api-contract.yaml", "docs/NOTES.MD"]), false);
  for (const file of [
    "apps/api/src/index.ts",
    ".github/workflows/ci.yml",
    "package.json",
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
  assert.deepEqual(planRun({ changedFiles: code, action: "synchronize", labels: [] }), { heavyRequired: true, runHeavy: false });
  assert.deepEqual(planRun({ changedFiles: code, action: "opened", labels: ["bug"] }), { heavyRequired: true, runHeavy: false });
  assert.deepEqual(planRun({ changedFiles: code, action: "ready_for_review", labels: [] }), { heavyRequired: true, runHeavy: true });
  assert.deepEqual(planRun({ changedFiles: code, action: "synchronize", labels: [FULL_CI_LABEL] }), { heavyRequired: true, runHeavy: true });
  assert.deepEqual(planRun({ changedFiles: code, action: "labeled", labels: ["bug", FULL_CI_LABEL] }), { heavyRequired: true, runHeavy: true });
  assert.deepEqual(planRun({ changedFiles: ["docs/github.md"], action: "ready_for_review", labels: [FULL_CI_LABEL] }), { heavyRequired: false, runHeavy: false });
});

const success = { result: "success" };
const skipped = { result: "skipped" };
const heavySuccess = { "test-api": success, "test-db": success, drive: success };
const heavySkipped = { "test-api": skipped, "test-db": skipped, drive: skipped };

test("重いジョブが要るのに動いていなければ、CI result は full-ci ラベルを求めて失敗する", () => {
  const problems = judgeResult({ needs: { plan: success, check: success, ...heavySkipped }, heavyRequired: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /full-ci/u);
});

test("重いジョブが要るときは、全部が成功したときだけ CI result が成功する", () => {
  assert.deepEqual(judgeResult({ needs: { plan: success, check: success, ...heavySuccess }, heavyRequired: true }), []);
  for (const [job, result] of [["test-api", "failure"], ["test-db", "cancelled"], ["drive", "skipped"]]) {
    const problems = judgeResult({ needs: { plan: success, check: success, ...heavySuccess, [job]: { result } }, heavyRequired: true });
    assert.ok(problems.some((problem) => problem.includes(job) && problem.includes(result)), `${job}: ${problems.join(" / ")}`);
  }
});

test("文書だけの変更は、軽いジョブが成功すれば重いジョブなしで CI result が成功する", () => {
  assert.deepEqual(judgeResult({ needs: { plan: success, check: success, ...heavySkipped }, heavyRequired: false }), []);
  const problems = judgeResult({ needs: { plan: success, check: { result: "failure" }, ...heavySkipped }, heavyRequired: false });
  assert.ok(problems.some((problem) => problem.includes("check")));
});

test("計画のジョブが失敗したら、重いジョブの要否によらず CI result は失敗する", () => {
  const problems = judgeResult({ needs: { plan: { result: "failure" }, check: success, ...heavySkipped }, heavyRequired: false });
  assert.ok(problems.some((problem) => problem.includes("plan")));
});

test("判定対象の一覧にないジョブが needs にあれば、成功を求める", () => {
  const problems = judgeResult({ needs: { plan: success, check: success, ...heavySkipped, extra: { result: "failure" } }, heavyRequired: false });
  assert.ok(problems.some((problem) => problem.includes("extra")));
});

test("文書だけの変更で重いジョブが動いたら、計画と食い違うので失敗にする", () => {
  const problems = judgeResult({ needs: { plan: success, check: success, ...heavySuccess }, heavyRequired: false });
  assert.equal(problems.length, HEAVY_JOBS.length);
});

test("needs に判定対象のジョブが欠けていたら失敗にする", () => {
  const problems = judgeResult({ needs: { plan: success, check: success }, heavyRequired: true });
  assert.ok(problems.some((problem) => problem.includes("test-api")));
});

async function withRepository(callback) {
  const directory = await mkdtemp(path.join(tmpdir(), "ci-plan-"));
  const git = (...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8" });
  try {
    git("init", "--quiet", "--initial-branch=main");
    git("config", "user.email", "ci@example.invalid");
    git("config", "user.name", "ci");
    await writeFile(path.join(directory, "a.txt"), "a\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "base");
    await callback({ directory, git });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("plan は直前のコミットとの差分とイベントから GITHUB_OUTPUT に書き出す", async () => {
  await withRepository(async ({ directory, git }) => {
    await writeFile(path.join(directory, "notes.md"), "n\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "docs");
    const eventPath = path.join(directory, "event.json");
    const outputPath = path.join(directory, "output.txt");
    await writeFile(eventPath, JSON.stringify({ action: "synchronize", pull_request: { labels: [{ name: FULL_CI_LABEL }] } }));
    execFileSync(process.execPath, [script, "plan"], {
      cwd: directory,
      env: { ...process.env, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath },
    });
    assert.equal(await readFile(outputPath, "utf8"), "heavy-required=false\nrun-heavy=false\n");

    await writeFile(path.join(directory, "a.txt"), "b\n");
    git("commit", "--quiet", "-am", "code");
    await writeFile(outputPath, "");
    execFileSync(process.execPath, [script, "plan"], {
      cwd: directory,
      env: { ...process.env, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath },
    });
    assert.equal(await readFile(outputPath, "utf8"), "heavy-required=true\nrun-heavy=true\n");
  });
});

test("plan は移動元も変更として数え、重いジョブが読む文書を docs/ の外へ移す変更を文書だけと見なさない", async () => {
  await withRepository(async ({ directory, git }) => {
    await mkdir(path.join(directory, "docs/harness/state-charts"), { recursive: true });
    await writeFile(path.join(directory, "docs/harness/state-charts/invitation.md"), "stateDiagram-v2\n  [*] --> Pending\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "chart");
    git("mv", "docs/harness/state-charts/invitation.md", "docs/invitation.md");
    git("commit", "--quiet", "-m", "move");
    const eventPath = path.join(directory, "event.json");
    const outputPath = path.join(directory, "output.txt");
    await writeFile(eventPath, JSON.stringify({ action: "synchronize", pull_request: { labels: [] } }));
    execFileSync(process.execPath, [script, "plan"], {
      cwd: directory,
      env: { ...process.env, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath },
    });
    assert.equal(await readFile(outputPath, "utf8"), "heavy-required=true\nrun-heavy=false\n");
  });
});

test("plan は日本語のファイル名もそのまま判定する", async () => {
  await withRepository(async ({ directory, git }) => {
    await writeFile(path.join(directory, "メモ.md"), "m\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "japanese");
    const eventPath = path.join(directory, "event.json");
    const outputPath = path.join(directory, "output.txt");
    await writeFile(eventPath, JSON.stringify({ action: "synchronize", pull_request: { labels: [] } }));
    execFileSync(process.execPath, [script, "plan"], {
      cwd: directory,
      env: { ...process.env, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath },
    });
    assert.equal(await readFile(outputPath, "utf8"), "heavy-required=false\nrun-heavy=false\n");
  });
});

test("result は needs の JSON を読み、問題があれば理由を出して終了コード 1 で終わる", () => {
  const run = (needs, heavyRequired) => {
    try {
      execFileSync(process.execPath, [script, "result"], {
        env: { ...process.env, CI_NEEDS: JSON.stringify(needs), CI_HEAVY_REQUIRED: heavyRequired },
        encoding: "utf8",
        stdio: "pipe",
      });
      return { status: 0, stderr: "" };
    } catch (error) {
      return { status: error.status, stderr: error.stderr };
    }
  };
  assert.equal(run({ plan: success, check: success, ...heavySuccess }, "true").status, 0);
  const failed = run({ plan: success, check: success, ...heavySkipped }, "true");
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /full-ci/u);
  assert.equal(run({ plan: success, check: success, ...heavySkipped }, "").status, 1, "要否が読めないときは重いジョブを要るとする");
});
