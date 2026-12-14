import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { extractCopy, findOrphans, run } from "../scripts/copy-orphans.mjs";

const editorPath = "apps/client/app/shared-form/persistent-editor.tsx";
const scenarioPath = ".agents/skills/verify/scenarios/ai-mail-regenerate.mjs";
const registerPath = "apps/client/app/routes/register.tsx";

const editorBefore = `export function Editor({ value }) {
  return <section>
    <p>下書き revision {value.document.revision}・試験用の版の数 {value.versions.length}/20</p>
  </section>;
}
`;
const editorAfter = editorBefore.replace("下書き revision {value.document.revision}", "下書き 試験稿 {value.document.revision}");

const scenarioBefore = `export default async function aiMailRegenerate({ editor }) {
  await editor.getByText(/^下書き revision 1・/u).waitFor({ timeout: 60_000 });
  await editor.getByText(/^下書き revision 2・/u).waitFor({ timeout: 30_000 });
}
`;
const scenarioAfter = scenarioBefore.replaceAll("下書き revision", "下書き 試験稿");

const registerBefore = `export function RegistrationForm({ submitting }) {
  return <button type="submit" className="register-form__submit">
    {submitting
      ? "試験用の送信中の表示"
      : "確認待ちアカウントを作成"}
  </button>;
}
`;

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" },
  });
}

async function write(cwd, files) {
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
    await writeFile(path.join(cwd, file), content);
  }
}

async function commit(cwd, files) {
  await write(cwd, files);
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--message", "change");
}

async function repository(t, mainFiles) {
  const cwd = await mkdtemp(path.join(tmpdir(), "minori-copy-orphans-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  git(cwd, "init", "--quiet", "--initial-branch", "work");
  await commit(cwd, mainFiles);
  git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD");
  return cwd;
}

function check(cwd) {
  const lines = [];
  const status = run({ cwd, log: (line) => lines.push(line) });
  return { status, lines };
}

test("#373 の最初のコミット: 画面の文言だけ変えて旧文言を待つシナリオが残ると失敗する", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await commit(cwd, { [editorPath]: editorAfter });
  const { status, lines } = check(cwd);
  assert.equal(status, 1);
  assert.deepEqual(lines.filter((line) => line.startsWith("古い文言")), [
    `古い文言『下書き revision』が ${scenarioPath}:2 に残っています。新しい文言に直してください`,
    `古い文言『下書き revision』が ${scenarioPath}:3 に残っています。新しい文言に直してください`,
  ]);
});

test("#373 の2つ目のコミット: シナリオも新しい文言に直すと通る", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await commit(cwd, { [editorPath]: editorAfter });
  await commit(cwd, { [scenarioPath]: scenarioAfter });
  assert.equal(check(cwd).status, 0);
});

test("コミット前の作業ツリーの変更と、まだ add していない参照も比べる", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await write(cwd, { [editorPath]: editorAfter });
  assert.equal(check(cwd).status, 1);
  await write(cwd, { [scenarioPath]: scenarioAfter, "docs/new-recipe.md": "下書き revision を待つ\n" });
  assert.deepEqual(check(cwd).lines, ["古い文言『下書き revision』が docs/new-recipe.md:1 に残っています。新しい文言に直してください"]);
});

test("#364: 条件式の枝にある文字列の文言を変えて、docs に旧文言が残ると失敗する", async (t) => {
  const cwd = await repository(t, {
    [registerPath]: registerBefore,
    "docs/registration.md": "# 登録\n\n「確認待ちアカウントを作成」を押す。\n",
  });
  await commit(cwd, { [registerPath]: registerBefore.replace("確認待ちアカウントを作成", "試験用アカウントを作成") });
  const { status, lines } = check(cwd);
  assert.equal(status, 1);
  assert.ok(lines.includes("古い文言『確認待ちアカウントを作成』が docs/registration.md:3 に残っています。新しい文言に直してください"), lines.join("\n"));
});

test("tests と verify のどこに残っても見つけ、対象外の場所は見ない", async (t) => {
  const cwd = await repository(t, {
    [editorPath]: editorBefore,
    "tests/helpers/editor-text.mjs": "export const line = \"下書き revision 1\";\n",
    ".agents/skills/verify/features/README.md": "- 下書き revision を確かめる\n",
    "apps/client/app/notes.md": "下書き revision\n",
    "README.md": "下書き revision\n",
  });
  await commit(cwd, { [editorPath]: editorAfter });
  const found = check(cwd).lines.filter((line) => line.startsWith("古い文言"));
  assert.deepEqual(found, [
    "古い文言『下書き revision』が .agents/skills/verify/features/README.md:1 に残っています。新しい文言に直してください",
    "古い文言『下書き revision』が tests/helpers/editor-text.mjs:1 に残っています。新しい文言に直してください",
  ]);
});

test("文言を .ts の定数へ移しただけなら、旧文言として扱わない", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await commit(cwd, {
    [editorPath]: editorBefore.replace("下書き revision {value.document.revision}", "{REVISION_LABEL} {value.document.revision}"),
    "apps/client/app/shared-form/editor-copy.ts": "export const REVISION_LABEL = \"下書き revision\";\n",
  });
  assert.equal(check(cwd).status, 0);
});

test("旧文言を記録として残す文書は探さない", async (t) => {
  const cwd = await repository(t, {
    [editorPath]: editorBefore,
    "docs/harness/mistakes.md": "| 『下書き revision』を変えた |\n",
    "docs/verification/hirano0-evidence.md": "下書き revision を確かめた\n",
    "docs/requirements/v0.6/screens.md": "下書き revision\n",
    "docs/requirements/v0.7/09-change-log.md": "下書き revision をやめた\n",
    "docs/requirements/v0.7/screens.md": "下書き revision\n",
  });
  await commit(cwd, { [editorPath]: editorAfter });
  assert.deepEqual(check(cwd).lines, ["古い文言『下書き revision』が docs/requirements/v0.7/screens.md:1 に残っています。新しい文言に直してください"]);
});

test("日本語のパスも引用符なしで読む", async (t) => {
  const cwd = await repository(t, { "apps/client/app/画面.tsx": editorBefore, "docs/手順.md": "下書き revision\n" });
  await commit(cwd, { "apps/client/app/画面.tsx": editorAfter });
  assert.deepEqual(check(cwd).lines, ["古い文言『下書き revision』が docs/手順.md:1 に残っています。新しい文言に直してください"]);
});

test("別の部品へ移しただけの文言は、旧文言として扱わない", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await commit(cwd, {
    [editorPath]: editorAfter,
    "apps/client/app/shared-form/revision-label.tsx": "export const RevisionLabel = () => <span>下書き revision</span>;\n",
  });
  assert.equal(check(cwd).status, 0);
});

test("消した部品の文言も比べる", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  git(cwd, "rm", "--quiet", editorPath);
  git(cwd, "commit", "--quiet", "--message", "remove");
  assert.equal(check(cwd).status, 1);
});

test("main と差がなければ通る", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  const { status, lines } = check(cwd);
  assert.equal(status, 0);
  assert.deepEqual(lines, ["copy-orphans: main から消えた画面文言0件のうち、検証手順・docs・tests に残るものはない。"]);
});

test("origin/main がなければ取得を案内して失敗する", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore });
  git(cwd, "update-ref", "-d", "refs/remotes/origin/main");
  const { status, lines } = check(cwd);
  assert.equal(status, 1);
  assert.match(lines.join("\n"), /git fetch origin main/u);
});

test("JSX のテキストと、子の式に表示する文字列だけを4文字以上で取り出す", () => {
  const source = `export const View = ({ a, b, status }) => <main className="layout-main" aria-label="試験用の領域">
    <h1>  試験用の版の
      一覧 </h1>
    <p>試験用</p>
    {a ? "試験用の処理中" : b ?? "試験用の失敗"}
    {status === "failed" ? <em title="試験用の説明">試験用の終了。</em> : null}
    {format("試験用の引数")}
    {items.map((item) => <li key="list-item">{item}</li>)}
  </main>;
`;
  assert.deepEqual(extractCopy(source, "view.tsx"), ["試験用の版の 一覧", "試験用の処理中", "試験用の失敗", "試験用の終了。"]);
});

test("改行をまたぐ文言は、今のソースでも空白を詰めて比べる", () => {
  const { removed, orphans } = findOrphans({
    previousCopy: ["試験用の版の 一覧"],
    currentSources: ["<h1>試験用の版の\n      一覧</h1>"],
    references: [{ file: "docs/a.md", lines: ["試験用の版の 一覧"] }],
  });
  assert.deepEqual(removed, []);
  assert.deepEqual(orphans, []);
});

test("同じ旧文言が何度出ても、行ごとに1回だけ挙げる", () => {
  const { removed, orphans } = findOrphans({
    previousCopy: ["試験用の旧文言", "試験用の旧文言"],
    currentSources: ["<p>試験用の新文言</p>"],
    references: [{ file: "tests/a.mjs", lines: ["x", "試験用の旧文言"] }],
  });
  assert.deepEqual(removed, ["試験用の旧文言"]);
  assert.deepEqual(orphans, [{ text: "試験用の旧文言", file: "tests/a.mjs", line: 2 }]);
});

test("pnpm verify は history・lint・境界・harness のあとに旧文言を調べる", async () => {
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["check:copy-orphans"], "node scripts/copy-orphans.mjs");
  assert.match(scripts.verify, /^pnpm check:history && pnpm lint && pnpm check:boundaries && pnpm check:harness && pnpm check:copy-orphans && /u);
});
