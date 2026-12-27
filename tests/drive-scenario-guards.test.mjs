import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { repositoryRoot, scenariosDirectory } from "../scripts/verify-app.mjs";

const MOTION_SUPPORT = `${scenariosDirectory}/support/motion.mjs`;

const rules = [
  {
    id: "animation-finished-reject",
    pattern: /\.finished\b(?!\s*\.catch)/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && file !== MOTION_SUPPORT,
    message: "シナリオで Animation.finished を直接待たない。取り消されたアニメーションの finished は AbortError で reject する。落ち着きは support/motion.mjs の settleMotion で待つ（HIRANO-762）",
    bad: ["page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));", "await pill.getAnimations()[0].finished;"],
    good: ["await settleMotion(page);", "animation.finished.catch(() => undefined)", "for (const animation of element.getAnimations()) animation.finish();"],
  },
  {
    id: "unawaited-drive-seed",
    pattern: /(?<![\w.]|await |return )\b(?:joinGarden|addMember|grantOperator|feedbackRows|expireSessions|expireInvitations)\(/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`),
    message: "joinGarden・addMember・grantOperator・feedbackRows・expireSessions・expireInvitations は API の D1 窓口へ送る Promise を返す。await しないと seed が終わる前に画面操作が始まる（HIRANO-762）",
    bad: ["  addMember(staff, owner.garden, \"member\");", "const joined = joinGarden(user, { garden: \"園\" });", "const rows = feedbackRows(author).find((row) => row.ok);", "  expireInvitations(late.email);"],
    good: ["  await addMember(staff, owner.garden, \"member\");", "const rows = (await feedbackRows(author)).find((row) => row.ok);", "async function signIn({ addMember, grantOperator }) {", "  await expireSessions(user);"],
  },
  {
    id: "cross-process-sqlite-write",
    pattern: /["']d1["']\s*,\s*["']execute["']/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) || /^scripts\/(?:verify-app|drive-)[\w-]*\.mjs$/u.test(file),
    message: "drive は wrangler d1 execute を別プロセスで動かさない。起動中の API と同じローカル SQLite を書くと SQLITE_BUSY で落ちる。D1 は executeLocalD1（scripts/verify-app-d1.mjs）で API の窓口から触る（HIRANO-762）",
    bad: ["wranglerCommand([\"d1\", \"execute\", DATABASE_NAME, \"--local\"])", "spawnSync(node, [wrangler, 'd1', 'execute'])"],
    good: ["wranglerCommand([\"d1\", \"migrations\", \"apply\", DATABASE_NAME])", "await executeLocalD1(run, [AUTH_RATE_LIMIT_RESET]);"],
  },
];

async function filesUnder(directory) {
  const entries = await readdir(path.join(repositoryRoot, directory), { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(relative);
    return entry.name.endsWith(".mjs") ? [relative] : [];
  }));
  return nested.flat();
}

function violations(rule, file, source) {
  return source.split("\n").flatMap((line, index) => (rule.pattern.test(line) ? [`${file}:${index + 1}: ${line.trim()}`] : []));
}

for (const rule of rules) {
  test(`drive の検査 ${rule.id} は悪例を止め、良例を通す`, () => {
    for (const line of rule.bad) assert.equal(rule.pattern.test(line), true, `悪例を見逃した: ${line}`);
    for (const line of rule.good) assert.equal(rule.pattern.test(line), false, `良例を止めた: ${line}`);
  });

  test(`drive の検査 ${rule.id}：${rule.message}`, async () => {
    const files = [...await filesUnder(scenariosDirectory), ...await filesUnder("scripts")].filter(rule.files);
    assert.ok(files.length > 0, "検査の対象が0件");
    const found = (await Promise.all(files.map(async (file) => violations(rule, file, await readFile(path.join(repositoryRoot, file), "utf8"))))).flat();
    assert.deepEqual(found, []);
  });
}
