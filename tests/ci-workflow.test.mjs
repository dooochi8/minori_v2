import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { COUNTS_ARTIFACT, COUNTS_FILE } from "../scripts/ci-result.mjs";
import { FULL_RUN_FILES } from "../scripts/ci-reuse.mjs";
import { GUARD_FILES } from "../scripts/fuzz-release.mjs";
import { RETAKE_BUDGET_MS } from "../scripts/drive-recording.mjs";
import { partitionScenarios } from "../scripts/drive-shards.mjs";
import { listScenarioNames, runsDirectory } from "../scripts/verify-app.mjs";

function jobBlocks(source) {
  const jobsSection = source.slice(source.indexOf("\njobs:\n"));
  return [...jobsSection.matchAll(/^ {2}([^\s:]+):\n((?: {4}.*\n|\n)+)/gmu)].map(([, name, body]) => ({ name, body }));
}

const workflowUrl = new URL("../.github/workflows/ci.yml", import.meta.url);
const workflow = await readFile(workflowUrl, "utf8");

test("Playwright の版はワークフローの env の1か所で固定し、ほかの場所に版を書かない", () => {
  assert.match(workflow, /^env:\n {2}PLAYWRIGHT_VERSION: \d+\.\d+\.\d+\n/mu);
  assert.doesNotMatch(workflow, /playwright@\d/u);
});

test("CI は PR の毎回の push と main への push で始まる", () => {
  const triggers = /^on:\n((?: {2}.*\n)+)/mu.exec(workflow)[1];
  assert.equal(triggers, "  pull_request:\n  push:\n    branches: [main]\n");
});

const UNLESS_REUSED = "${{ !cancelled() && !needs.reuse.outputs.reused }}";
const JOB_GATES = {
  reuse: { needs: null, condition: "${{ github.event_name == 'push' }}" },
  "changed-branches": { needs: "[check, test-api, drive]", condition: "${{ !cancelled() && needs.check.result == 'success' && needs.test-api.result == 'success' && needs.drive.result == 'success' }}" },
};

test("ジョブを省くのは、main で PR の CI の結果を使い回すときだけ", () => {
  for (const { name, body } of jobBlocks(workflow).filter((job) => job.name !== "result")) {
    const gate = { needs: /^ {4}needs: (.+)$/mu.exec(body)?.[1] ?? null, condition: /^ {4}if: (.+)$/mu.exec(body)?.[1] ?? null };
    assert.deepEqual(gate, JOB_GATES[name] ?? { needs: "reuse", condition: UNLESS_REUSED }, name);
  }
});

test("ステップを条件で省くのは、check が install の失敗後を止める条件と、drive・ブラウザ表の cache にない OS パッケージの保存と、drive・ブラウザ表の証跡の保存だけ", () => {
  const conditions = [...workflow.matchAll(/^ {6,}(?:- )?if: (.+)$/gmu)].map(([, condition]) => condition);
  const afterInstall = "${{ !cancelled() && steps.install.outcome == 'success' }}";
  assert.deepEqual(conditions, [...Array.from({ length: 6 }, () => afterInstall), "${{ steps.os-packages.outputs.cache-hit != 'true' }}", "always()", "${{ steps.os-packages.outputs.cache-hit != 'true' }}", "always()"]);
});

test("reuse は読み取りの権限だけで、PR の CI の記録と、main に残した2つの OS パッケージの cache を調べる", () => {
  const reuse = jobBlocks(workflow).find(({ name }) => name === "reuse").body;
  assert.match(reuse, /^ {4}permissions:\n {6}contents: read\n {6}actions: read\n {6}pull-requests: read\n {4}outputs:\n {6}reused: \$\{\{ steps\.decide\.outputs\.reused \}\}\n {4}steps:\n/mu);
  const steps = [...reuse.matchAll(/^ {6}- name: (.+)$/gmu)].map(([, name]) => name);
  for (const name of steps) assert.equal(stepBlock(reuse, name).fields["continue-on-error"], "true", `${name} が落ちても、使い回さずに全部のジョブを動かす`);
  const decide = stepBlock(reuse, "Look for the same tree in the pull request CI");
  assert.equal(decide.fields.run, "node scripts/ci-reuse.mjs");
  assert.deepEqual(decide.fields.env, {
    CHROMIUM_PACKAGES_CACHED: "${{ steps.chromium-packages.outputs.cache-hit }}",
    WEBKIT_PACKAGES_CACHED: "${{ steps.webkit-packages.outputs.cache-hit }}",
    GH_TOKEN: "${{ github.token }}",
  });
  for (const [label, id, jobName] of [["Chromium", "chromium-packages", "drive"], ["WebKit and Chromium", "webkit-packages", "browser-matrix"]]) {
    const lookup = stepBlock(reuse, `Look up OS packages for ${label}`).fields;
    const restored = stepBlock(jobBlocks(workflow).find(({ name }) => name === jobName).body, `Restore OS packages for ${label}`).fields;
    assert.equal(lookup.id, id);
    assert.equal(lookup.uses, restored.uses);
    assert.deepEqual(lookup.with, { ...restored.with, "lookup-only": "true" }, "使う側と同じ key を調べる");
  }
  const environments = [...workflow.matchAll(/echo "environment=(.+)" >> "\$GITHUB_OUTPUT"/gu)].map(([, value]) => value);
  assert.deepEqual(environments, Array.from({ length: 3 }, () => "${PLAYWRIGHT_VERSION}-${ImageOS:?}-${ImageVersion:?}"), "3つのジョブが同じ形の key を作る");
});

test("同じ PR（または main）の古い実行を取り消す", () => {
  assert.match(workflow, /^concurrency:\n {2}group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}\n {2}cancel-in-progress: true\n/mu);
});

test("CI runs every required gate", () => {
  for (const command of [
    "pnpm install --frozen-lockfile",
    "pnpm lint",
    "pnpm check:boundaries",
    "pnpm check:harness",
    "pnpm typecheck",
    "pnpm test:root",
    "node scripts/test-floor.mjs api --shard \"$API_TEST_SHARD\" -- pnpm test:api:shard",
    "pnpm test:db",
    "pnpm build",
  ]) {
    assert.ok(workflow.includes(`run: ${command}\n`), command);
  }

  const { body: reuse } = jobBlocks(workflow).find(({ name }) => name === "reuse");
  assert.doesNotMatch(workflow.replace(reuse, ""), /continue-on-error:/u, "失敗を見逃してよいのは、落ちたら全部のジョブを動かす reuse だけ");
});

test("CI uses read-only permissions and does not expose or upload secrets", () => {
  assert.match(workflow, /^permissions:\n\s{2}contents: read$/mu);
  assert.doesNotMatch(workflow, /^\s+[a-z-]+: write\s*$/mu);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./u);
  const uploads = jobBlocks(workflow).flatMap(({ name, body }) => [...body.matchAll(/uses: actions\/upload-artifact@.*\n {8}with:\n {10}name: (.+)\n/gu)].map(([, artifact]) => [name, artifact]));
  assert.equal(uploads.length, [...workflow.matchAll(/upload-artifact/gu)].length);
  assert.deepEqual(uploads, [
    ["check", "branch-coverage-root"],
    ["test-api", "branch-coverage-api-${{ matrix.shard }}"],
    ["drive", "drive-evidence-${{ matrix.shard }}"],
    ["drive", "branch-coverage-drive-${{ matrix.shard }}"],
    ["browser-matrix", "browser-matrix-evidence"],
    ["result", "test-counts"],
  ], "artifact を上げるのは drive とブラウザ表の証跡・分岐の記録・CI result の件数の記録だけ");
});

test("root と DB は件数を job output で CI result へ渡し、CI result は読み取りの権限だけで main の記録と比べてから件数を上げる", () => {
  const jobs = jobBlocks(workflow);
  const job = (name) => jobs.find((candidate) => candidate.name === name).body;
  for (const [name, suite, step, command] of [["check", "root", "Root tests", "pnpm test:root"], ["test-db", "db", "DB tests", "pnpm test:db"]]) {
    const outputs = /^ {4}outputs:\n((?: {6}.*\n)+)/mu.exec(job(name));
    assert.ok(outputs, `${name} は件数を outputs で渡す`);
    assert.equal(outputs[1], `      ${suite}_shard_1: \${{ steps.${suite}.outputs.${suite}_shard_1 }}\n`, name);
    const { fields } = stepBlock(job(name), step);
    assert.equal(fields.id, suite, step);
    assert.equal(fields.run, command, step);
  }
  const result = job("result");
  assert.match(result, /^ {4}permissions:\n {6}contents: read\n {6}actions: read\n {6}pull-requests: read\n {4}steps:\n/mu, "CI result は main の実行と PR のコミットを読むだけ");
  const judge = stepBlock(result, "Require every job to succeed");
  assert.deepEqual(judge.fields.env, {
    CI_NEEDS: "${{ toJSON(needs) }}",
    CI_EVENT: "${{ github.event_name }}",
    PR_NUMBER: "${{ github.event.pull_request.number }}",
    GH_TOKEN: "${{ github.token }}",
  });
  const upload = stepBlock(result, "Upload test counts");
  assert.ok(judge.index < upload.index, "判定が通ったあとにだけ記録を上げる");
  assert.equal(upload.fields.if, undefined, "判定が通れば、PR でも main でも記録を上げる");
  assert.deepEqual(upload.fields.with, { name: COUNTS_ARTIFACT, path: `.artifacts/test-counts/${COUNTS_FILE}`, "if-no-files-found": "error", "retention-days": "${{ github.event_name == 'push' && 90 || 1 }}" });
});

test("CI の判定を決めるファイルは、判定を変える PR の決まりと、検査を弱めていないかの確認と、使い回さない一覧に載っている", async () => {
  const judging = jobBlocks(workflow).filter(({ name }) => ["reuse", "result"].includes(name)).flatMap(({ body }) => [...body.matchAll(/^ {8}run: node (scripts\/\S+\.mjs)$/gmu)].map(([, script]) => script));
  assert.deepEqual(judging, ["scripts/ci-reuse.mjs", "scripts/ci-result.mjs"]);
  const rule = (await readFile(new URL("../docs/github.md", import.meta.url), "utf8")).split("\n").find((line) => line.startsWith("- 判定は PR 側の"));
  assert.ok(rule, "docs/github.md に「- 判定は PR 側の」で始まる行がない");
  for (const file of [".github/workflows/ci.yml", ...judging]) {
    assert.ok(rule.includes(`\`${file}\``), `docs/github.md の判定の行に ${file} がない`);
    assert.ok(GUARD_FILES.includes(file), `scripts/fuzz-release.mjs の GUARD_FILES に ${file} がない`);
    assert.ok(Object.hasOwn(FULL_RUN_FILES, file), `scripts/ci-reuse.mjs の FULL_RUN_FILES に ${file} がない`);
  }
});

function stepBlock(job, name) {
  const match = new RegExp(`^ {6}- name: ${name}\\n((?: {8}.*\\n)+)`, "mu").exec(job);
  assert.ok(match, name);
  const fields = {};
  let section = null;
  for (const line of match[1].split("\n").filter(Boolean)) {
    const [, indent, key, value] = /^( +)([\w-]+):\s*(.*)$/u.exec(line);
    if (indent.length === 8) {
      section = value === "" ? key : null;
      fields[key] = value === "" ? {} : value;
    } else fields[section][key] = value;
  }
  return { index: match.index, fields };
}

test("drive は時間切れでも証跡の evidence だけを短い保存期間で artifact に残し、state やログは上げない", () => {
  const drive = jobBlocks(workflow).find((job) => job.name === "drive").body;
  const jobTimeout = Number(/^ {4}timeout-minutes: (\d+)\n/mu.exec(drive)[1]);
  const scenarios = stepBlock(drive, "Drive scenarios");
  const upload = stepBlock(drive, "Upload drive evidence");
  assert.ok(jobTimeout - Number(scenarios.fields["timeout-minutes"]) >= 6, "Playwright の導入が5分近くかかっても、drive は step の上限まで回り、upload の時間も残る");
  assert.ok(Number(scenarios.fields["timeout-minutes"]) * 60_000 - RETAKE_BUDGET_MS >= 60_000, "撮り直しの枠は step の上限より1分以上短くし、cleanup の時間を残す");
  assert.ok(scenarios.index < upload.index, "drive のあとに上げる");
  assert.equal(upload.fields.if, "always()");
  assert.match(upload.fields.uses, /^actions\/upload-artifact@[a-f0-9]{40} # v\d+\.\d+\.\d+$/u);
  assert.deepEqual(upload.fields.with, {
    name: "drive-evidence-${{ matrix.shard }}",
    path: `${runsDirectory}/*/evidence/`,
    "include-hidden-files": "true",
    "if-no-files-found": "warn",
    "retention-days": "14",
  });
});

test("browser-matrix は drive と同じ版の Playwright で WebKit と Chromium を入れ、リリースマトリクスの全行を回して証跡を残す", () => {
  const matrix = jobBlocks(workflow).find((job) => job.name === "browser-matrix").body;
  const jobTimeout = Number(/^ {4}timeout-minutes: (\d+)\n/mu.exec(matrix)[1]);
  assert.match(matrix, /npm install --global "playwright@\$\{PLAYWRIGHT_VERSION\}"\n/u, "drive と同じ PLAYWRIGHT_VERSION の版で入れる");
  const install = matrix.indexOf("      - name: Install WebKit and Chromium\n");
  assert.ok(install >= 0, "WebKit と Chromium を入れる step がある");
  assert.match(matrix, /NODE_PATH=\$\(npm root -g\)/u);
  const run = stepBlock(matrix, "Release matrix");
  const upload = stepBlock(matrix, "Upload browser matrix evidence");
  assert.equal(run.fields.run, "pnpm drive matrix", "--rows で絞らず全行を回す");
  assert.ok(install < run.index && run.index < upload.index);
  assert.ok(Number(run.fields["timeout-minutes"]) < jobTimeout, "時間切れでも upload の時間を残す");
  assert.equal(upload.fields.if, "always()");
  assert.deepEqual(upload.fields.with, {
    name: "browser-matrix-evidence",
    path: `${runsDirectory}/*/evidence/`,
    "include-hidden-files": "true",
    "if-no-files-found": "warn",
    "retention-days": "14",
  });
});

test("CI pins every third-party action to an immutable commit", () => {
  const actionReferences = [...workflow.matchAll(/^\s+uses:\s+([^\s#]+)/gmu)].map(
    ([, reference]) => reference,
  );

  assert.ok(actionReferences.length > 0);
  for (const reference of actionReferences) {
    assert.match(reference, /^[^@\s]+@[a-f0-9]{40}$/u);
  }
});

const COVERAGE_DIRECTORY = "${{ runner.temp }}/v8-coverage";
const COVERAGE_RUNS = [
  { jobName: "check", suite: "root", tests: "Root tests", shard: null },
  { jobName: "test-api", suite: "api", tests: "API tests", shard: "${{ matrix.shard }}/${{ strategy.job-total }}" },
  { jobName: "drive", suite: "drive", tests: "Drive scenarios", shard: "${{ matrix.shard }}/${{ strategy.job-total }}" },
];

test("root・API・drive の試験は網羅率を記録し、試験のあとで分岐の記録だけを artifact に上げる", () => {
  for (const { jobName, suite, tests, shard } of COVERAGE_RUNS) {
    const job = jobBlocks(workflow).find((candidate) => candidate.name === jobName).body;
    const measured = stepBlock(job, tests);
    const collected = stepBlock(job, "Collect branch coverage");
    const uploaded = stepBlock(job, "Upload branch coverage");
    assert.equal(measured.fields.env.NODE_V8_COVERAGE, COVERAGE_DIRECTORY, jobName);
    assert.ok(measured.index < collected.index && collected.index < uploaded.index, jobName);
    assert.deepEqual(collected.fields.env, shard === null ? undefined : { BRANCH_SHARD: shard }, jobName);
    assert.equal(collected.fields.run, `node scripts/branch-coverage.mjs ${suite}${shard === null ? "" : ' --shard "$BRANCH_SHARD"'} --raw "$RUNNER_TEMP/v8-coverage" --out "$RUNNER_TEMP/branch-coverage"`);
    assert.equal(uploaded.fields.with.path, "${{ runner.temp }}/branch-coverage/", "生の記録は上げない");
    assert.equal(uploaded.fields.with["if-no-files-found"], "error", jobName);
  }
  assert.equal([...workflow.matchAll(/NODE_V8_COVERAGE/gu)].length, COVERAGE_RUNS.length);
});

test("変更した分岐の判定は、3つの suite の記録がそろってから main の履歴と比べて行う", () => {
  const job = jobBlocks(workflow).find(({ name }) => name === "changed-branches").body;
  const downloaded = stepBlock(job, "Download branch coverage");
  assert.deepEqual(downloaded.fields.with, { pattern: "branch-coverage-*", path: "${{ runner.temp }}/branch-coverage", "merge-multiple": "true" });
  assert.equal(stepBlock(job, "Changed branches").fields.run, `node scripts/changed-branches.mjs --require ${COVERAGE_RUNS.map(({ suite }) => suite).join(",")} --records "$RUNNER_TEMP/branch-coverage"`);
});

test("CI は試験のジョブを待ちなしで並列に動かし、判定を CI result に集める", () => {
  const jobs = jobBlocks(workflow);
  const names = jobs.map(({ name }) => name);
  assert.deepEqual(names, ["reuse", "check", "test-api", "drive", "browser-matrix", "test-db", "changed-branches", "result"]);
  const job = (name) => jobs.find((candidate) => candidate.name === name).body;
  const judged = names.filter((name) => name !== "result");
  for (const name of judged.filter((candidate) => candidate !== "reuse")) {
    assert.match(job(name), /run: pnpm install --frozen-lockfile/u, name);
  }

  const result = job("result");
  assert.match(result, /name: CI result\n/u);
  const needs = /needs: \[([^\]]+)\]\n/u.exec(result);
  assert.ok(needs, "result は needs を一覧で持つ");
  assert.deepEqual(new Set(needs[1].split(", ")), new Set(judged), "CI result はほかの全ジョブを判定する");
  assert.match(result, /^ {4}if: always\(\)\n/mu);
  assert.match(result, /CI_NEEDS: \$\{\{ toJSON\(needs\) \}\}\n/u);
  assert.match(result, /run: node scripts\/ci-result\.mjs\n/u);
  assert.doesNotMatch(result, /pnpm install/u, "判定だけのジョブは依存を入れない");
});

test("どの workflow のジョブも ubuntu-latest で、上限時間つきで動く", async () => {
  const directory = new URL("./", workflowUrl);
  const files = await readdir(directory);
  assert.ok(files.includes("ci.yml"));
  for (const file of files) {
    const source = await readFile(new URL(file, directory), "utf8");
    const jobs = jobBlocks(source);
    assert.equal(jobs.length, [...source.slice(source.indexOf("\njobs:\n")).matchAll(/^ {2}\S/gmu)].length, `${file}: jobBlocks が全部のジョブを拾う`);
    assert.ok(jobs.length > 0, file);
    for (const { name, body } of jobs) {
      assert.match(body, /^ {4}timeout-minutes: \d+\n/mu, `${file} ${name}`);
      assert.match(body, /^ {4}runs-on: ubuntu-latest\n/mu, `${file} ${name}: larger runners は有料なので使わない`);
    }
  }
});

test("check は Build が typegen 済みの状態を前提にする順で回し、途中の失敗でも残りの検査の結果を出す", () => {
  const check = jobBlocks(workflow).find((job) => job.name === "check").body;
  const steps = ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "pnpm typecheck", "pnpm test:root", "pnpm build"];
  const order = steps.map((command) => check.indexOf(`run: ${command}\n`));
  assert.ok(order.every((index) => index >= 0), "check は Lint・境界・ハーネス・型・Root tests・Build を回す");
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "Build は typecheck の typegen のあとに回す");
  assert.match(check, /id: install\n\s+run: pnpm install --frozen-lockfile\n/u);
  for (const command of steps) {
    assert.match(check, new RegExp(`if: \\$\\{\\{ !cancelled\\(\\) && steps\\.install\\.outcome == 'success' \\}\\}\\n\\s+run: ${command}\\n`, "u"), command);
  }
});

test("完全履歴は Phase 0 証跡の検査を回す check と、main との差分を見る changed-branches だけが取得する", () => {
  for (const { name, body } of jobBlocks(workflow)) {
    if (name === "check" || name === "changed-branches") assert.match(body, /fetch-depth: 0/u);
    else assert.doesNotMatch(body, /fetch-depth: 0/u, name);
  }
});

test("pnpm test and pnpm verify still run every suite locally", async () => {
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts.test, "pnpm test:root && pnpm test:api && pnpm test:db");
  assert.match(scripts["test:root"], /^pnpm check:history && pnpm typegen && tsc -b && /u, "test:root must stop early on a shallow clone and run standalone from a fresh checkout");
  assert.match(scripts["test:api"], /^pnpm typegen && tsc -b && /u, "test:api must run standalone from a fresh checkout");
  assert.doesNotMatch(scripts["test:db"], /tsc -b|typegen/u);
  for (const gate of ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "pnpm typecheck", "pnpm test", "pnpm build"]) {
    assert.ok(scripts.verify.includes(gate), gate);
  }
});

test("API tests は Node の test-shard で分け、shard の失敗を隠さない", async () => {
  const jobs = jobBlocks(workflow);
  const shards = jobs.find((job) => job.name === "test-api").body;
  const matrix = /shard: \[([\d, ]+)\]/u.exec(shards);
  assert.ok(matrix, "test-api は shard の matrix を持つ");
  const indexes = matrix[1].split(",").map((value) => Number(value.trim()));
  assert.deepEqual(indexes, indexes.map((_, index) => index + 1), "shard は 1 から順に抜けなく並べる");
  const total = "${{ strategy.job-total }}";
  assert.ok(shards.startsWith(`    name: API tests (\${{ matrix.shard }}/${total})\n`), "ジョブ名に shard と、matrix から数えた総数を出す");
  assert.equal(stepBlock(shards, "API tests").fields.env.API_TEST_SHARD, `\${{ matrix.shard }}/${total}`, "総数は matrix から数え、直書きしない");
  assert.match(shards, /fail-fast: false/u);
  assert.match(shards, /id: api\n(?: {8}.*\n)*? {8}run: node scripts\/test-floor\.mjs api --shard "\$API_TEST_SHARD" -- pnpm test:api:shard\n/u, "各 shard は件数を test-floor で GITHUB_OUTPUT に書く");
  const outputs = /^ {4}outputs:\n((?: {6}.*\n)+)/mu.exec(shards);
  assert.ok(outputs, "test-api は shard の件数を outputs で CI result へ渡す");
  assert.equal(outputs[1], indexes.map((index) => `      api_shard_${index}: \${{ steps.api.outputs.api_shard_${index} }}\n`).join(""), "outputs は matrix の全 shard を並べる");
  const { scripts } = JSON.parse(await readFile(new URL("../apps/api/package.json", import.meta.url), "utf8"));
  assert.equal(scripts.test, "pnpm build:test-workers && node --test tests/*.test.mjs");
  assert.equal(scripts["test:shard"], 'pnpm build:test-workers && node --test --test-shard="$API_TEST_SHARD" tests/*.test.mjs');
  const root = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).scripts;
  assert.match(root["test:api:shard"], /^pnpm typegen && tsc -b && pnpm --filter @minori\/api test:shard$/u);
});

function driveShardIndexes(drive) {
  const strategy = /^ {4}strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}shard: \[([\d, ]+)\]\n/mu.exec(drive);
  assert.ok(strategy, "drive は fail-fast を切った shard の matrix を持ち、1つの組の失敗でほかの組を止めない");
  return strategy[1].split(",").map((value) => Number(value.trim()));
}

test("Drive scenarios は合成モードのシナリオを shard に分けて版を固定した Chromium で回し、秘密情報を使わない", async () => {
  const drive = jobBlocks(workflow).find((job) => job.name === "drive").body;
  const indexes = driveShardIndexes(drive);
  assert.ok(indexes.length >= 2, "drive は2つ以上に分ける");
  assert.deepEqual(indexes, indexes.map((_, index) => index + 1), "shard は 1 から順に抜けなく並べる");
  const total = "${{ strategy.job-total }}";
  assert.ok(drive.startsWith(`    name: Drive scenarios (\${{ matrix.shard }}/${total})\n`), "ジョブ名に shard と、matrix から数えた総数を出す");
  const scenarios = stepBlock(drive, "Drive scenarios");
  assert.deepEqual(scenarios.fields.env, { DRIVE_SHARD: `\${{ matrix.shard }}/${total}`, NODE_V8_COVERAGE: COVERAGE_DIRECTORY }, "総数は matrix から数え、直書きしない");
  assert.equal(scenarios.fields.run, 'pnpm drive:ci --shard "$DRIVE_SHARD"');
  assert.match(drive, /npm install --global "playwright@\$\{PLAYWRIGHT_VERSION\}"\n/u, "Playwright はワークフローの PLAYWRIGHT_VERSION の版で入れる");
  assert.match(drive, /playwright install --with-deps chromium\n/u);
  assert.match(drive, /NODE_PATH=\$\(npm root -g\)/u);
  assert.match(drive, /run: pnpm typegen && pnpm exec tsc -b\n/u);
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["drive:ci"], "node scripts/verify-app.mjs suite");
});

const SLOWEST_RUNNER_RATIO = 1.3;
const SUITE_OVERHEAD_SECONDS = 30;

test("Drive scenarios は、いちばん遅い実行機に当たっても、どの組も step の上限に収まる見積もりになる", async () => {
  const drive = jobBlocks(workflow).find((job) => job.name === "drive").body;
  const total = driveShardIndexes(drive).length;
  const limit = Number(stepBlock(drive, "Drive scenarios").fields["timeout-minutes"]) * 60;
  const slowest = partitionScenarios(await listScenarioNames(), total).map((shard) => Math.ceil(shard.seconds * SLOWEST_RUNNER_RATIO) + SUITE_OVERHEAD_SECONDS);
  assert.ok(Math.max(...slowest) <= limit, `遅い実行機での見積もり ${slowest.join("・")} 秒が、step の上限 ${limit} 秒を超える。長いシナリオを短くするか、本人の OK を取って組を増やす`);
});

function assertCachedOsPackages(job, { browsers, key, before }) {
  const label = browsers === "chromium" ? "Chromium" : "WebKit and Chromium";
  const restored = stepBlock(job, `Restore OS packages for ${label}`);
  const saved = stepBlock(job, `Save OS packages for ${label}`);
  const path = "~/.cache/playwright-os-packages/*.deb";
  assert.deepEqual(restored.fields.with, { path, key: `${key}-\${{ steps.playwright.outputs.environment }}` }, "別の版の cache を拾う restore-keys は置かない");
  assert.deepEqual(saved.fields.with, { path, key: "${{ steps.os-packages.outputs.cache-primary-key }}" });
  assert.ok(saved.index < stepBlock(job, before).index, "シナリオが落ちても次の実行で使えるように先に残す");
  const [, cached, uncached] = /if \[ "\$OS_PACKAGES_CACHED" = "true" \] && ([\s\S]+?) {10}else\n([\s\S]+?) {10}fi\n/u.exec(job);
  assert.match(cached, /dpkg --install/u);
  assert.match(cached, new RegExp(`playwright install ${browsers}\\n`, "u"));
  assert.doesNotMatch(cached, /apt|--with-deps/u);
  assert.match(uncached, new RegExp(`playwright install --with-deps ${browsers}\\n`, "u"));
}

test("Drive は Chromium 用の OS パッケージを版ごとの cache から apt なしで入れ、なければ apt から取ってシナリオの前に残す", () => {
  const drive = jobBlocks(workflow).find((job) => job.name === "drive").body;
  assertCachedOsPackages(drive, { browsers: "chromium", key: "playwright-os-packages", before: "Drive scenarios" });
});

test("browser-matrix も WebKit と Chromium の OS パッケージを drive と別の key の cache から入れ、なければ apt から取って matrix の前に残す", () => {
  const matrix = jobBlocks(workflow).find((job) => job.name === "browser-matrix").body;
  assertCachedOsPackages(matrix, { browsers: "webkit chromium", key: "playwright-os-packages-webkit-chromium", before: "Release matrix" });
});
