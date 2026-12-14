import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { extractCopy, run } from "../scripts/copy-orphans.mjs";

const editorPath = "apps/client/app/shared-form/persistent-editor.tsx";
const scenarioPath = ".agents/skills/verify/scenarios/ai-mail-regenerate.mjs";
const registerPath = "apps/client/app/routes/register.tsx";

const editorBefore = `export function Editor({ value }) {
  return <section>
    <p>下書き revision {value.document.revision}・保存した版 {value.versions.length}/20</p>
  </section>;
}
`;
const editorAfter = editorBefore.replace("下書き revision {value.document.revision}", "下書き 改訂 {value.document.revision}");

const scenarioBefore = `export default async function aiMailRegenerate({ editor }) {
  await editor.getByText(/^下書き revision 1・/u).waitFor({ timeout: 60_000 });
  await editor.getByText(/^下書き revision 2・/u).waitFor({ timeout: 30_000 });
}
`;
const scenarioAfter = scenarioBefore.replaceAll("下書き revision", "下書き 改訂");

const registerBefore = `export function RegistrationForm({ submitting }) {
  return <button type="submit" className="register-form__submit">
    {submitting
      ? "安全に登録しています…"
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

test("コミット前の作業ツリーの変更も比べる", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await write(cwd, { [editorPath]: editorAfter });
  assert.equal(check(cwd).status, 1);
  await write(cwd, { [scenarioPath]: scenarioAfter });
  assert.equal(check(cwd).status, 0);
});

test("#364: 条件式の枝にある文字列の文言を変えて、docs に旧文言が残ると失敗する", async (t) => {
  const cwd = await repository(t, {
    [registerPath]: registerBefore,
    "docs/registration.md": "# 登録\n\n「確認待ちアカウントを作成」を押す。\n",
  });
  await commit(cwd, { [registerPath]: registerBefore.replace("確認待ちアカウントを作成", "アカウントを作成") });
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
  const source = `export const View = ({ a, b, status }) => <main className="layout-main" aria-label="本文の領域">
    <h1>  保存した版の
      一覧 </h1>
    <p>保存済</p>
    {a ? "生成しています" : b ?? "生成できません"}
    {status === "failed" ? <em title="失敗の説明">失敗しました。</em> : null}
    {format("呼び出しの引数")}
    {items.map((item) => <li key="list-item">{item}</li>)}
  </main>;
`;
  assert.deepEqual(extractCopy(source, "view.tsx"), ["保存した版の 一覧", "生成しています", "生成できません", "失敗しました。"]);
});

test("pnpm verify は history・lint・境界・harness のあとに旧文言を調べる", async () => {
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["check:copy-orphans"], "node scripts/copy-orphans.mjs");
  assert.match(scripts.verify, /^pnpm check:history && pnpm lint && pnpm check:boundaries && pnpm check:harness && pnpm check:copy-orphans && /u);
});
