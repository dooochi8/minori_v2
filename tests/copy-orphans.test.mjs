import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { applyKept, copyPhrases, extractCopy, extractJapanese, findOrphans, parseKept, quotedPhrases, run } from "../scripts/copy-orphans.mjs";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const editorPath = "apps/client/app/shared-form/persistent-editor.tsx";
const scenarioPath = ".agents/skills/verify/scenarios/ai-mail-regenerate.mjs";
const registerPath = "apps/client/app/routes/register.tsx";
const screenPath = "apps/client/app/routes/screen.tsx";
const recipePath = ".agents/skills/verify/features/recipe.md";
const waitPath = ".agents/skills/verify/scenarios/screen.mjs";
const legalPath = "apps/client/app/routes/legal.tsx";
const authRecipePath = ".agents/skills/verify/features/auth.md";
const consentPath = ".agents/skills/verify/scenarios/auth-consent.mjs";
const keptPath = "scripts/copy-orphans.kept.json";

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
      : "試験用の登録を送る"}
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
  const cwd = await mkdtemp(path.join(tmpdir(), "copy-orphans-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  git(cwd, "init", "--quiet", "--initial-branch", "work");
  await commit(cwd, mainFiles);
  git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD");
  return cwd;
}

function check(cwd) {
  const lines = [];
  const status = run({ cwd, log: (line) => lines.push(line) });
  return { status, lines, found: lines.filter((line) => line.startsWith("古い文言")) };
}

test("#373 の最初のコミット: 画面の文言だけ変えて旧文言を待つシナリオが残ると失敗する", async (t) => {
  const cwd = await repository(t, { [editorPath]: editorBefore, [scenarioPath]: scenarioBefore });
  await commit(cwd, { [editorPath]: editorAfter });
  const { status, found } = check(cwd);
  assert.equal(status, 1);
  assert.deepEqual(found, [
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
  assert.deepEqual(check(cwd).found, ["古い文言『下書き revision』が docs/new-recipe.md:1 に残っています。新しい文言に直してください"]);
});

test("#364: 条件式の枝にある文字列の文言を変えて、docs に旧文言が残ると失敗する", async (t) => {
  const cwd = await repository(t, {
    [registerPath]: registerBefore,
    "docs/registration.md": "# 登録\n\n「試験用の登録を送る」を押す。\n",
  });
  await commit(cwd, { [registerPath]: registerBefore.replace("試験用の登録を送る", "試験用の登録を出す") });
  const { status, lines } = check(cwd);
  assert.equal(status, 1);
  assert.ok(lines.includes("古い文言『試験用の登録を送る』が docs/registration.md:3 に残っています。新しい文言に直してください"), lines.join("\n"));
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
  assert.deepEqual(check(cwd).found, [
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

test("まだ add していない新しいファイルへ分けた文言も、組み立てた文言として扱う", async (t) => {
  const cwd = await repository(t, {
    [screenPath]: "export const A = () => <p>試験用の一覧へ戻る</p>;\n",
    [waitPath]: 'getByText("試験用の一覧へ戻る");\n',
  });
  await write(cwd, {
    [screenPath]: "export const A = () => <Back />;\n",
    "apps/client/app/back.ts": 'export const PARTS = ["試験用の一覧", "へ戻る"];\n',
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
  assert.deepEqual(check(cwd).found, ["古い文言『下書き revision』が docs/requirements/v0.7/screens.md:1 に残っています。新しい文言に直してください"]);
});

test("日本語のパスも引用符なしで読む", async (t) => {
  const cwd = await repository(t, { "apps/client/app/画面.tsx": editorBefore, "docs/手順.md": "下書き revision\n" });
  await commit(cwd, { "apps/client/app/画面.tsx": editorAfter });
  assert.deepEqual(check(cwd).found, ["古い文言『下書き revision』が docs/手順.md:1 に残っています。新しい文言に直してください"]);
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

test("JSX のテキストと、子の式に表示する4文字からの文字列だけを取り出す", () => {
  const source = `export const View = ({ a, b, status }) => <main className="layout-main" aria-label="試験用の領域">
    <h1>  試験用の版の
      一覧 </h1>
    <p>試験用</p>
    {a ? "試験用の処理中" : b ?? "試験用の失敗"}
    {"試験用の左の項" && a}
    {status === "failed" ? <em title="試験用の説明">試験用の終了。</em> : null}
    {format("試験用の引数")}
    {items.map((item) => <li key="list-item">{item}</li>)}
  </main>;
`;
  assert.deepEqual(extractCopy(source, "view.tsx"), ["試験用の版の 一覧", "試験用の処理中", "試験用の失敗", "試験用の終了。"]);
});

function orphansOf({ before, after, references }) {
  const files = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return findOrphans({
    sources: files.map((file) => ({ file, before: before[file] ?? null, after: after[file] ?? null })),
    references: Object.entries(references).map(([file, content]) => ({ file, lines: content.split("\n") })),
  });
}

test("改行をまたぐ文言は、今のソースでも空白を詰めて比べる", () => {
  const { removed, orphans } = orphansOf({
    before: { [screenPath]: "export const A = () => <h1>試験用の版の 一覧</h1>;" },
    after: { [screenPath]: "export const A = () => <h1>試験用の版の\n      一覧</h1>;" },
    references: { "docs/a.md": "試験用の版の 一覧" },
  });
  assert.deepEqual(removed, []);
  assert.deepEqual(orphans, []);
});

test("同じ旧文言が何度出ても、行ごとに1回だけ挙げる", () => {
  const { removed, orphans } = orphansOf({
    before: { [screenPath]: "export const A = () => <><p>試験用の旧文言</p><p>試験用の旧文言</p></>;" },
    after: { [screenPath]: "export const A = () => <p>試験用の新文言</p>;" },
    references: { "tests/a.mjs": "x\n試験用の旧文言" },
  });
  assert.deepEqual(removed, ["試験用の旧文言"]);
  assert.deepEqual(orphans, [{ text: "試験用の旧文言", file: "tests/a.mjs", line: 2 }]);
});

const legalBefore = `export const meta = () => [{ name: "description", content: "規約の説明（試験用の下書き）" }];
export default function Legal() { return <p>この規約は試験用の下書きです。</p>; }
`;
const legalAfter = `export const meta = () => [{ name: "description", content: "規約の説明" }];
export default function Legal() { return <p>第1条 この規約を適用します。</p>; }
`;

async function legalReplaced(t, extra = {}) {
  const cwd = await repository(t, { [legalPath]: legalBefore, [authRecipePath]: "# 認証\n\n- リンクから `/legal/terms` を開く（試験用の下書きと版）。\n" });
  await commit(cwd, { [legalPath]: legalAfter, ...extra });
  return cwd;
}

test("HIRANO-656: 規約の本文を差し替えて、手順書に旧文言の一部だけが残ると失敗する", async (t) => {
  const cwd = await legalReplaced(t);
  const { status, found } = check(cwd);
  assert.equal(status, 1);
  assert.deepEqual(found, [`古い文言『試験用の下書き』が ${authRecipePath}:3 に残っています。新しい文言に直してください`]);
  await write(cwd, { [authRecipePath]: "# 認証\n\n- リンクから `/legal/terms` を開く（施行日と版）。\n" });
  assert.equal(check(cwd).status, 0);
});

const absenceLine = 'expect(!shown.includes("試験用の下書き"));';
const keptAbsence = { file: consentPath, text: "試験用の下書き", line: absenceLine, reason: "差し替え前の本文が出ないことを確かめる" };

test("旧文言が出ないことを確かめる行は、理由と行の本文を書いたものだけ残せる", async (t) => {
  const cwd = await legalReplaced(t, { [consentPath]: `  ${absenceLine}\n`, [keptPath]: JSON.stringify([keptAbsence]) });
  assert.deepEqual(check(cwd).found, [`古い文言『試験用の下書き』が ${authRecipePath}:3 に残っています。新しい文言に直してください`]);
  await write(cwd, { [authRecipePath]: "# 認証\n" });
  assert.equal(check(cwd).status, 0);
  await write(cwd, { [consentPath]: `  ${absenceLine}\nawait step("試験用の下書きを開く");\n` });
  assert.deepEqual(check(cwd).found, [`古い文言『試験用の下書き』が ${consentPath}:2 に残っています。新しい文言に直してください`]);
  await write(cwd, { [consentPath]: `${absenceLine}\n`, [waitPath]: `${absenceLine}\n` });
  assert.deepEqual(check(cwd).found, [`古い文言『試験用の下書き』が ${waitPath}:1 に残っています。新しい文言に直してください`]);
});

test("残した行を、旧文言を待つ行にすり替えると失敗する", async (t) => {
  const waiting = 'await getByText("試験用の下書き").waitFor();';
  const cwd = await legalReplaced(t, { [authRecipePath]: "# 認証\n", [consentPath]: `${waiting}\n`, [keptPath]: JSON.stringify([keptAbsence]) });
  assert.deepEqual(check(cwd).lines, [
    `古い文言『試験用の下書き』が ${consentPath}:1 に残っています。新しい文言に直してください`,
    `${keptPath} の『試験用の下書き』の行が ${consentPath} にない。項目を消すか、line を今の行に合わせる: ${absenceLine}`,
    `直さなくてよい行は、${keptPath} に file・text・line（行の本文）・reason を書いて残せる。旧文言が画面に出ないことを確かめる行、API が同じ文言を返して表示し続ける行、前からある文字列で組み立て直しただけで表示が変わらない行が当たる。main に既にある項目は効かないので、同じ行を残すときは reason を今回の理由に書き直す。`,
  ]);
});

const keptOrphan = { file: consentPath, text: "試験用の 下書き", line: 2 };
const keptReferences = [{ file: consentPath, lines: ["", `  ${absenceLine}`] }, { file: waitPath, lines: [absenceLine] }];
const KEPT_CASES = [
  { name: "空白の違いは同じ文言とみなす", kept: [keptAbsence], unresolved: [], stale: [] },
  { name: "別の文言の項目では残せない", kept: [{ ...keptAbsence, text: "試験用の別の文言" }], unresolved: [keptOrphan], stale: [] },
  { name: "分岐点からある項目では残せない", kept: [keptAbsence], keptBefore: [keptAbsence], unresolved: [keptOrphan], stale: [] },
  { name: "分岐点からある項目も、理由を書き直せば残せる", kept: [keptAbsence], keptBefore: [{ ...keptAbsence, reason: "前の理由" }], unresolved: [], stale: [] },
  { name: "行が別のファイルにだけあれば古い項目とする", kept: [{ ...keptAbsence, line: "x" }], unresolved: [keptOrphan], stale: [{ ...keptAbsence, line: "x" }], extra: [{ file: "docs/a.md", lines: ["x"] }] },
];

for (const { name, kept, keptBefore = [], unresolved, stale, extra = [] } of KEPT_CASES) {
  test(`残す理由の一覧: ${name}`, () => {
    assert.deepEqual(applyKept({ orphans: [keptOrphan], references: [...keptReferences, ...extra], kept, keptBefore }), { unresolved, stale });
  });
}

test("main に残した項目は、後の変更の直し漏らしを隠さない", async (t) => {
  const refusal = "apps/api/src/refusal.ts";
  const line = 'getByText("試験用の招待は期限切れ")';
  const cwd = await repository(t, {
    [refusal]: 'export const message = "試験用の招待は期限切れ";\n',
    [waitPath]: `${line}\n`,
    [keptPath]: JSON.stringify([{ file: waitPath, text: "試験用の招待は期限切れ", line, reason: "API が同じ文言を返す" }]),
  });
  await commit(cwd, { [refusal]: 'export const message = "別の説明を出す";\n' });
  assert.equal(check(cwd).found.length, 1);
});

test("分岐点の一覧が壊れていても、それを直す変更は通る", async (t) => {
  const cwd = await repository(t, { [keptPath]: "[" });
  await commit(cwd, { [keptPath]: "[]\n" });
  assert.equal(check(cwd).status, 0);
});

test("シンボリックリンクとバイナリは読まない", async (t) => {
  const cwd = await legalReplaced(t, { [authRecipePath]: "# 認証\n", "docs/image.bin": "\u0000この規約は試験用の下書きです。" });
  await symlink("../apps", path.join(cwd, "docs/link"));
  await symlink("loop", path.join(cwd, "docs/loop"));
  git(cwd, "add", "--all");
  assert.equal(check(cwd).status, 0);
});

test("残した行が消えただけなら、項目を消す案内だけを出す", async (t) => {
  const cwd = await legalReplaced(t, { [authRecipePath]: "# 認証\n", [keptPath]: JSON.stringify([keptAbsence]) });
  assert.deepEqual(check(cwd).lines, [`${keptPath} の『試験用の下書き』の行が ${consentPath} にない。項目を消すか、line を今の行に合わせる: ${absenceLine}`]);
});

test("main に入った後の残す理由の一覧は、無関係な変更を止めない", async (t) => {
  const cwd = await repository(t, { [legalPath]: legalAfter, [consentPath]: `${absenceLine}\n`, [keptPath]: JSON.stringify([keptAbsence]) });
  await commit(cwd, { "apps/client/app/parts.ts": '// 試験用の下書きを差し替えた\nexport const PARTS = ["試験用の", "下書き"];\n' });
  assert.equal(check(cwd).status, 0);
});

test("残す理由の一覧は、項目の形が違えば受け付けない", () => {
  assert.deepEqual(parseKept(JSON.stringify([keptAbsence])), [keptAbsence]);
  for (const entry of [null, "x", {}, { file: "a", text: "b", line: "c" }, { ...keptAbsence, reason: " " }, { ...keptAbsence, line: 1 }, { ...keptAbsence, lines: 1 }]) {
    assert.throws(() => parseKept(JSON.stringify([entry])), /file・text・line・reason/u, JSON.stringify(entry));
  }
  assert.throws(() => parseKept("{}"), /配列で書く/u);
});

test("残す理由の一覧が JSON として壊れていれば、スタックではなく理由だけを出して失敗する", async (t) => {
  const cwd = await repository(t, { [keptPath]: "[" });
  const { status, lines } = check(cwd);
  assert.equal(status, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^copy-orphans: scripts\/copy-orphans\.kept\.json を JSON として読めない。/u);
  assert.doesNotMatch(lines[0], /git fetch/u);
});

const MISSED_REFERENCES = [
  { name: "属性の値", source: screenPath, before: 'const A = () => <button aria-label="試験用の旧ボタン" />;', line: 'page.getByRole("button", { name: "試験用の旧ボタン" })', text: "試験用の旧ボタン" },
  { name: ".ts の定数", source: "apps/client/app/copy.ts", before: 'export const LEAD = "試験用の旧説明";', line: "page.getByText('試験用の旧説明')", text: "試験用の旧説明" },
  { name: "packages の表示名", source: "packages/contracts/src/labels.ts", before: 'export const L = { owner: "試験用の旧役割" };', line: "getByText(`試験用の旧役割`)", text: "試験用の旧役割" },
  { name: "API の文言", source: "apps/api/src/router.ts", before: 'fail("試験用の旧エラー。");', line: "getByText(/^試験用の旧エラー/u)", text: "試験用の旧エラー" },
  { name: "埋め込みのあるテンプレート", source: screenPath, before: "const a = `試験用の旧件数 ${n} 件`;", line: "getByText(/試験用の旧件数 \\d+ 件/u)", text: "試験用の旧件数" },
  { name: "長い文言の途中だけを待つ行", source: screenPath, before: "const A = () => <p>試験用の旧案内を最後まで読んでください。</p>;", line: 'getByText("旧案内を最後まで")', text: "旧案内を最後まで" },
  { name: "句点で終わる後半だけを待つ行", source: screenPath, before: "const a = `「${title}」を旧棚へ移しました。`;", line: 'getByText("旧棚へ移しました。")', text: "旧棚へ移しました。" },
  { name: "読点をまたぐ途中だけを待つ正規表現", source: screenPath, before: "const A = () => <p>試験用の旧案内を、最後まで読んでください。</p>;", line: "getByText(/旧案内を、最後まで/u)", text: "旧案内を、最後まで" },
  { name: "先に / がある行の正規表現", source: screenPath, before: "const A = () => <p>試験用の旧案内を、最後まで読んでください。</p>;", line: 'goto("/runs"); getByText(/旧案内を、最後まで/u)', text: "旧案内を、最後まで" },
  { name: "正規表現の | の後半", source: screenPath, before: "const a = `${name}に旧参加しましたと記録する`;", line: "getByText(/別の案内|に旧参加しました/u)", text: "に旧参加しました" },
  { name: "step の名前", source: screenPath, before: "const A = () => <h1>試験用の旧見出し</h1>;", line: 'await step("screen › 見出し「試験用の旧見出し」を表示")', text: "試験用の旧見出し" },
];

for (const { name, source, before, line, text } of MISSED_REFERENCES) {
  test(`検証シナリオに残った旧文言を見つける: ${name}`, () => {
    const after = before.replace("旧", "新");
    const references = { [waitPath]: `\n${line}\n` };
    assert.deepEqual(orphansOf({ before: { [source]: before }, after: { [source]: after }, references }).orphans, [{ text, file: waitPath, line: 2 }]);
    assert.deepEqual(orphansOf({ before: { [source]: before }, after: { [source]: before }, references }).orphans, []);
  });
}

test("packages と API の文言の変更も比べ、ライセンス文は探さない", async (t) => {
  const labels = "packages/contracts/src/labels.ts";
  const router = "apps/api/src/transport/router.ts";
  const cwd = await repository(t, {
    [labels]: 'export const LABELS = { owner: "試験用の旧役割" };\n',
    [router]: 'export const refuse = () => fail("試験用の旧エラー");\n',
    [screenPath]: "export const A = () => <p>Coming soon</p>;\n",
    [waitPath]: 'getByText("試験用の旧役割");\ngetByText("試験用の旧エラー");\ngetByText("Coming soon");\n',
    ".agents/skills/verify/LICENSE": "Coming soon\n",
  });
  await commit(cwd, { [labels]: "export const LABELS = {};\n", [router]: "export const refuse = () => fail();\n", [screenPath]: "export const A = () => <p />;\n" });
  assert.deepEqual(check(cwd).found, ["試験用の旧役割", "試験用の旧エラー", "Coming soon"].map((text, index) => `古い文言『${text}』が ${waitPath}:${index + 1} に残っています。新しい文言に直してください`));
});

test("部品や定数へ分けて組み立てる形に変えただけの文言は、旧文言として扱わない", () => {
  const before = { [screenPath]: "const A = () => <><Link>← 試験用の一覧へ戻る</Link><h1>試験の毎日を、育てる。</h1></>;" };
  const after = {
    [screenPath]: 'const A = () => <><Back to="試験用の一覧" /><h1><PhraseText phrases={["試験の", "毎日を、", "育てる。"]} /></h1></>;',
    "apps/client/app/back.tsx": "export const Back = ({ to }) => <Link>← {to}へ戻る</Link>;",
  };
  const references = { [waitPath]: 'getByRole("link", { name: "← 試験用の一覧へ戻る" }); getByText("試験の毎日を、育てる。")', "docs/a.md": "試験の毎日を、育てる。" };
  assert.deepEqual(orphansOf({ before, after, references }).orphans, []);
  assert.deepEqual(orphansOf({ before, after: { [screenPath]: after[screenPath].replace("試験用の一覧", "試験用の別画面"), "apps/client/app/back.tsx": after["apps/client/app/back.tsx"] }, references }).orphans, [
    { text: "← 試験用の一覧へ戻る", file: waitPath, line: 1 },
  ]);
});

test("文言の一部だけの一致は検証シナリオと手順書だけで探し、docs と tests では全文の一致だけを探す", () => {
  const before = { [screenPath]: "const A = () => <p>試験用の旧案内です。続けて読みます。</p>;" };
  const after = { [screenPath]: "const A = () => <p>別の案内です。</p>;" };
  const line = "「試験用の旧案内です」と書く";
  assert.deepEqual(orphansOf({ before, after, references: { [recipePath]: line, "docs/a.md": line, "tests/a.mjs": line } }).orphans, [
    { text: "試験用の旧案内です", file: recipePath, line: 1 },
  ]);
});

test("旧文言は引用符と文の切れ目で語句に分け、引用の直前直後で途切れた地の文は語句にしない", () => {
  assert.deepEqual(copyPhrases("画面を開く（仮の文書と版）。準備中は「準備中の札」を表示する"), ["画面を開く", "仮の文書と版", "準備中の札"]);
});

test("参照の行からは、引用符・括弧・リテラルの端で囲まれた語句だけを取り出す", () => {
  assert.deepEqual(quotedPhrases("画面を開く（仮の文書と版）。準備中は「準備中の札」を表示し、`run` の一覧から `runs` へ戻る", "a.md"), ["仮の文書と版", "準備中の札"]);
  assert.deepEqual(quotedPhrases("『二重の括弧』と(半角の括弧)と「文を、句点まで。」と`逆引用符の中`", "a.md"), ["二重の括弧", "半角の括弧", "文を、句点まで。"]);
  assert.deepEqual(quotedPhrases("name: `逆引用符の中`, other: '一重の引用符、読点つき'", "a.mjs"), ["逆引用符の中", "一重の引用符、読点つき"]);
  assert.deepEqual(quotedPhrases('getByText(/^試験稿 改訂 \\d+$/u); step("失敗の説明: 続き", "短い", "Token");', "a.mjs").filter((text) => !/["\\]/u.test(text)), ["試験稿 改訂", "失敗の説明: 続き"]);
});

test("手順書の地の文が、変えた長い文の途中と重なっただけなら挙げない", () => {
  const before = { [screenPath]: "const A = () => <p>本文を空にすると入れられます。本文なしで確かめる画面です。</p>;" };
  const after = { [screenPath]: "const A = () => <p>別の案内です。</p>;" };
  const references = { [recipePath]: "保存を失敗にすると、元に戻る。動きを `drive` で確かめる。", [waitPath]: 'expect(saved, `本文を空にすると: ${text}`);' };
  assert.deepEqual(orphansOf({ before, after, references }).orphans, []);
});

const splitLabel = "試験件名を複写";
const splitParts = 'export const PARTS = ["試験件名", "を複写"];';
const partsPath = "apps/client/app/parts.ts";
const REUSED_PARTS = [
  { name: "部品のファイルに変更がない", before: { [partsPath]: splitParts }, after: { [partsPath]: splitParts } },
  { name: "部品のファイルを移した", before: { [partsPath]: splitParts }, after: { "apps/client/app/moved.ts": splitParts } },
  { name: "前からある語だけの新しいファイルを足した", before: { [partsPath]: splitParts }, after: { [partsPath]: splitParts, "apps/client/app/heading.tsx": "const H = () => <h2>試験件名</h2>;" } },
];

for (const { name, before, after } of REUSED_PARTS) {
  test(`前からある文字列をつなぐと旧文言になるだけなら、表示中とみなさない: ${name}`, () => {
    const line = `getByRole("button", { name: "${splitLabel}", exact: true })`;
    assert.deepEqual(orphansOf({
      before: { ...before, [screenPath]: `const A = () => <button>${splitLabel}</button>;` },
      after: { ...after, [screenPath]: "const A = () => <button>試験件名を写す</button>;" },
      references: { [waitPath]: line, "tests/a.mjs": line },
    }).orphans, [waitPath, "tests/a.mjs"].map((file) => ({ text: splitLabel, file, line: 1 })));
  });
}

test("ファイルの改名と同時に変えた文言も比べる", async (t) => {
  const cwd = await repository(t, { [screenPath]: `const A = () => <button>${splitLabel}</button>;\n${"// 同じ行\n".repeat(20)}`, [waitPath]: `getByText("${splitLabel}")\n` });
  await rm(path.join(cwd, screenPath));
  await commit(cwd, { "apps/client/app/routes/renamed.tsx": `const A = () => <button>試験件名を写す</button>;\n${"// 同じ行\n".repeat(20)}` });
  assert.equal(check(cwd).found.length, 1);
});

test("1文字の文字列を挟んでつないでも、組み立てた文言とはみなさない", () => {
  const before = { [screenPath]: "const A = () => <p>保存する</p>;" };
  for (const parts of [["保", "存", "す", "る"], ["保存す", "る"]]) {
    const after = { [screenPath]: `const A = () => <p>控える</p>; const PARTS = ${JSON.stringify(parts)};` };
    assert.equal(orphansOf({ before, after, references: { [waitPath]: 'getByText("保存する")' } }).orphans.length, 1, parts.join("|"));
  }
});

test("隣り合う無関係な文字列をまたいで一致しても、表示中とみなさない", () => {
  const before = { [screenPath]: "const A = () => <p>保存する前に</p>;" };
  const after = { [screenPath]: 'const A = ["下書きを保存", "する前に"];' };
  assert.deepEqual(orphansOf({ before, after, references: { [waitPath]: 'getByText("保存する前に")' } }).orphans, [{ text: "保存する前に", file: waitPath, line: 1 }]);
});

test("画面から消えた文言は、API のメール本文などに同じ語が残っていても挙げる", () => {
  const mail = 'export const body = "試験の招待を受けるには次のリンクから進む。";';
  assert.deepEqual(orphansOf({
    before: { [screenPath]: "const A = () => <button>試験の招待を受ける</button>;", "apps/api/src/mail.ts": mail },
    after: { [screenPath]: "const A = () => <button>試験の招待に応じる</button>;", "apps/api/src/mail.ts": mail },
    references: { [waitPath]: 'getByRole("button", { name: "試験の招待を受ける" })' },
  }).orphans, [{ text: "試験の招待を受ける", file: waitPath, line: 1 }]);
});

test("API の文言を画面へ移しただけなら、旧文言として扱わない", () => {
  const refusal = "apps/api/src/refusal.ts";
  assert.deepEqual(orphansOf({
    before: { [refusal]: 'export const message = "試験用の招待は期限切れです";', [screenPath]: "const A = () => <p />;" },
    after: { [refusal]: "export const code = 1;", [screenPath]: "const A = () => <p>試験用の招待は期限切れです</p>;" },
    references: { [waitPath]: 'getByText("試験用の招待は期限切れです")' },
  }).orphans, []);
});

test("API から消えた文言は、全文を書いた地の文と、一部を囲んで書いた行のどちらでも挙げる", () => {
  const refusal = "apps/api/src/refusal.ts";
  assert.deepEqual(orphansOf({
    before: { [refusal]: 'export const message = "試験用の招待は期限切れです";' },
    after: { [refusal]: 'export const message = "別の説明を出す";' },
    references: { [recipePath]: "試験用の招待は期限切れですと出る", [waitPath]: 'getByText("試験用の招待")' },
  }).orphans, [
    { text: "試験用の招待は期限切れです", file: recipePath, line: 1 },
    { text: "試験用の招待", file: waitPath, line: 1 },
  ]);
});

test("矢印だけを外した変更も、矢印つきで待つ行を挙げる", () => {
  assert.deepEqual(orphansOf({
    before: { [screenPath]: "const A = () => <a>← 試験用の一覧</a>;" },
    after: { [screenPath]: "const A = () => <a>試験用の一覧</a>;" },
    references: { [waitPath]: 'getByRole("link", { name: "← 試験用の一覧" })', [recipePath]: "「試験用の一覧」を押す" },
  }).orphans, [{ text: "← 試験用の一覧", file: waitPath, line: 1 }]);
});

test("英字だけの文言も、定数へ移しただけなら挙げない", () => {
  assert.deepEqual(orphansOf({
    before: { [screenPath]: "const A = () => <p>Coming soon</p>;" },
    after: { [screenPath]: 'const SOON = "Coming soon"; const A = () => <p>{SOON}</p>;' },
    references: { [waitPath]: 'getByText("Coming soon")' },
  }).orphans, []);
});

test("空白を詰めて3文字以下の文言は探さない", () => {
  assert.deepEqual(extractCopy("const A = () => <><p>a bc</p><p>a bcd</p></>;", "view.tsx"), ["a bcd"]);
});

test("日本語を含む文字列を、属性・定数・テンプレートの区別なく取り出す", () => {
  const source = 'const LABEL = "試験の定数"; const A = () => <p title="試験の属性" className="layout">試験の本文 {`前${n}後ろ`}{"ascii only"}</p>;';
  assert.deepEqual(extractJapanese(source, "view.tsx"), ["試験の定数", "試験の属性", "試験の本文", "前", "後ろ"]);
  assert.deepEqual(extractJapanese('const a = <T,>(x: T) => "試験の定数";', "copy.ts"), ["試験の定数"]);
});

const label = fc.array(fc.constantFrom(..."あいうえおかきくけこ園児組保育日誌連絡帳"), { minLength: 4, maxLength: 12 }).map((letters) => letters.join(""));
const screen = (text) => `export const A = () => <p>${text}</p>;`;
const REFERENCE_FORMS = [
  (text) => `getByRole("button", { name: "${text}", exact: true })`,
  (text) => `getByText(/^${text}/u)`,
  (text) => `await step("screen › ボタン「${text}」を押す")`,
  (text) => `「${text}」を押す`,
];

test("性質: 消えた文言を書いた行はどの書き方でも見つかり、画面に残る文言の行は挙がらない", () => {
  fc.assert(fc.property(label, label, label, fc.constantFrom(...REFERENCE_FORMS), (removed, added, stays, form) => {
    fc.pre(![added, stays, added + stays].some((text) => text.includes(removed)));
    fc.pre(!form(stays).includes(removed));
    const { orphans } = orphansOf({
      before: { [screenPath]: screen(removed), "apps/client/app/other.tsx": screen(stays) },
      after: { [screenPath]: screen(added), "apps/client/app/other.tsx": screen(stays) },
      references: { [waitPath]: `${form(stays)}\n${form(removed)}` },
    });
    assert.deepEqual(orphans.map(({ text, line }) => ({ text, line })), [{ text: removed, line: 2 }]);
  }), fuzzOptions({ numRuns: 300 }));
});

test("このブランチの差分に、旧文言の直し漏らしがない", () => {
  const { status, lines } = check(fileURLToPath(new URL("..", import.meta.url)));
  assert.equal(status, 0, lines.join("\n"));
});

test("pnpm verify は history・lint・境界・harness のあとに旧文言を調べる", async () => {
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["check:copy-orphans"], "node scripts/copy-orphans.mjs");
  assert.match(scripts.verify, /^pnpm check:history && pnpm lint && pnpm check:boundaries && pnpm check:harness && pnpm check:copy-orphans && /u);
});
