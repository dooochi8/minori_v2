import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const INTERNAL_TERM = /(?<![A-Za-z_.])(Session|Token|Role|Run ID|owner|admin|member)(?![A-Za-z_])/giu;
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const TEXT_SEGMENT = /[^"'`<>{}=;]+/gu;
const RAW_ROLE_IN_TEXT = /(?<![=\w$])\{[\w.?]*\brole\}/u;

function findInternalTerms(line) {
  return (line.match(TEXT_SEGMENT) ?? [])
    .filter((segment) => JAPANESE.test(segment))
    .flatMap((segment) => [...segment.matchAll(INTERNAL_TERM)].map((match) => match[1]));
}

function findRawRoles(line) {
  return RAW_ROLE_IN_TEXT.test(line) ? ["role の保存値"] : [];
}

const repository = fileURLToPath(new URL("..", import.meta.url));
const clientApp = join(repository, "apps/client/app");

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "+types" ? [] : sourceFiles(path);
    return /\.(?:ts|tsx)$/u.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  }));
  return nested.flat();
}

test("日本語の文言に混ざった内部用語を見つけ、コードの識別子は見逃す", () => {
  assert.deepEqual(findInternalTerms('message: "Sessionの有効期限が切れました。"'), ["Session"]);
  assert.deepEqual(findInternalTerms("<span>付与するRole</span>"), ["Role"]);
  assert.deepEqual(findInternalTerms('"owner・admin限定"'), ["owner", "admin"]);
  assert.deepEqual(findInternalTerms("生成後はRun IDから保存結果を再取得できます。"), ["Run ID"]);
  assert.deepEqual(findInternalTerms("招待Tokenを確認できません"), ["Token"]);
  assert.deepEqual(findInternalTerms("<span>{member.name}さんの役割</span>"), []);
  assert.deepEqual(findInternalTerms('const role = useState<InvitationRole>("member");'), []);
  assert.deepEqual(findInternalTerms('<option value="member">{ROLE_LABELS.member}</option>'), []);
  assert.deepEqual(findInternalTerms("<p>ログインの有効期限が切れました。</p>"), []);
  assert.deepEqual(findInternalTerms('"ログイン(Session)"'), ["Session"]);
  assert.deepEqual(findInternalTerms('"SESSION, ログイン"'), ["SESSION"]);
});

test("役割の保存値をそのまま文言に埋め込む箇所を見つけ、属性や識別子は見逃す", () => {
  assert.deepEqual(findRawRoles("<span>{targetGarden.role} · 現在の所属を確認済み</span>"), ["role の保存値"]);
  assert.deepEqual(findRawRoles("<span>{ROLE_LABELS[targetGarden.role]}</span>"), []);
  assert.deepEqual(findRawRoles("<option key={role} value={role}>{ROLE_LABELS[role]}</option>"), []);
  assert.deepEqual(findRawRoles("const key = `create:${email}:${role}`;"), []);
});

test("クライアントの画面文言に Session・Token・Role・Run ID・owner・admin・member と役割の保存値を出さない", async () => {
  const files = await sourceFiles(clientApp);
  const findings = [];
  for (const file of files) {
    const lines = (await readFile(file, "utf8")).split("\n");
    lines.forEach((line, index) => {
      const terms = [...findInternalTerms(line), ...findRawRoles(line)];
      if (terms.length > 0) findings.push(`${relative(repository, file)}:${index + 1} ${terms.join(",")}`);
    });
  }
  assert.deepEqual(findings, []);
});
