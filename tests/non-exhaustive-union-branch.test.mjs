import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { explainNonExhaustiveUnionBranch, nonExhaustiveUnionBranches } from "../scripts/non-exhaustive-union-branch.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const REVIEWED_BRANCHES = {
  "apps/client/app/mail-compose/components.tsx": {
    "open-switch:reason": { count: 1, reason: "元の結果の案内の文。読めない理由をまとめて「接続を確認して」と出す。ファイルを HIRANO-735（#584）が書き換えている間は触らない" },
  },
  "apps/client/app/routes/shared-artifact.tsx": {
    "comparison-chain:reason": { count: 1, reason: "再取得のボタンを出さない3つの理由。ファイルを HIRANO-842 が書き換えている間は触らない" },
  },
  "apps/client/app/shared-artifacts/model.ts": {
    "open-switch:reason.code": { count: 1, reason: "読み取りでは起きない conflict・unknown を invalid に寄せる。ファイルを HIRANO-842 が書き換えている間は触らない" },
  },
};

const findingKey = ({ kind, value }) => `${kind}:${value}`;

function countByKey(findings) {
  const counts = {};
  for (const finding of findings) {
    const byKey = (counts[finding.file] ??= {});
    byKey[findingKey(finding)] = (byKey[findingKey(finding)] ?? 0) + 1;
  }
  return counts;
}

function reviewedCounts() {
  return Object.fromEntries(Object.entries(REVIEWED_BRANCHES).map(([file, entries]) =>
    [file, Object.fromEntries(Object.entries(entries).map(([key, { count }]) => [key, count]))]));
}

const PRELUDE = `import { restoreSession, type SessionState } from "./app-shell-model.js";
import { TextClientError, type OrganizationRequest, type OrganizationScope } from "./organization-http.js";
import type { AiRunPageError } from "./ai-results/hooks.js";
type Standing = "ready" | "unauthorized" | "consent_required" | "failed";
type Result = Readonly<{ kind: Standing }>;
export type { AiRunPageError, OrganizationRequest, OrganizationScope, Result, SessionState, Standing };
export { restoreSession, TextClientError };
`;
const PRELUDE_LINES = PRELUDE.split("\n").length - 1;

const SAMPLES = {
  maintenanceBeforeFix: `export async function authorize(request: OrganizationRequest, scope: OrganizationScope, signal?: AbortSignal) {
  const session = await restoreSession(request, signal);
  if (session.kind === "error" || session.kind === "consent_required") throw new TextClientError("unavailable");
  if (session.kind !== "authenticated" || session.session.user.id !== scope.userId) throw new TextClientError("unauthorized");
}`,
  recentRunsBeforeFix: `export function errorView(reason: AiRunPageError) {
  if (reason === "unauthorized" || reason === "consent_required" || reason === "identity_mismatch") return { kind: "loading" };
  return { kind: "error" };
}`,
  exhaustive: `const RETRYABLE = { ready: false, unauthorized: false, consent_required: false, failed: true } as const satisfies Record<Standing, boolean>;
export const retryable = (reason: Standing) => RETRYABLE[reason];
export function screen(reason: Standing): string {
  switch (reason) {
    case "ready": return "ready";
    case "unauthorized":
    case "consent_required": return "entry";
    case "failed": return "error";
  }
}
export function afterReady(result: Result): string {
  if (result.kind === "ready") return "ready";
  switch (result.kind) {
    case "unauthorized": return "login";
    case "consent_required": return "consent";
    case "failed": return "error";
  }
}
export function rejection(session: SessionState): string {
  switch (session.kind) {
    case "authenticated": return "ok";
    case "signed_out":
    case "deletion_pending": return "unauthorized";
    case "restoring":
    case "consent_required":
    case "update_required":
    case "maintenance":
    case "cleanup_failed":
    case "error": return "unavailable";
  }
}`,
  sameMeaning: `const UNAUTHORIZED = "unauthorized";
export function chains(result: Result, maybe: Result | undefined) {
  const { kind } = result;
  return [
    "unauthorized" === result.kind || "consent_required" === result.kind,
    result.kind == "unauthorized" || result.kind == "consent_required",
    (result.kind === "unauthorized") || ((result["kind"] === "consent_required")),
    result.kind === UNAUTHORIZED || result.kind === "consent_required",
    maybe?.kind === "unauthorized" || maybe?.kind === "consent_required",
    kind === "unauthorized" || kind === "consent_required",
    result.kind === "unauthorized" || Math.random() > 2 || result.kind === "consent_required",
    result.kind !== "unauthorized" && result.kind !== "consent_required",
    !(result.kind === "unauthorized" || result.kind === "consent_required"),
    result.kind as Standing === "unauthorized" || result.kind! === "failed",
  ];
}`,
  lists: `const ENTRIES: ReadonlySet<Standing> = new Set<Standing>(["unauthorized", "consent_required"]);
const LISTED: readonly Standing[] = ["unauthorized", "consent_required"];
export const inSet = (result: Result) => ENTRIES.has(result.kind);
export const inArray = (reason: Standing) => LISTED.includes(reason);
export const indexed = (reason: Standing) => LISTED.indexOf(reason) >= 0;
export const optional = (reason: Standing, entries?: ReadonlySet<Standing>) => entries?.has(reason);`,
  switches: `export function withDefault(reason: Standing) {
  switch (reason) {
    case "ready": return "ready";
    case "unauthorized": return "login";
    default: return "error";
  }
}
export function withoutDefault(reason: Standing, report: (label: string) => void) {
  switch (reason) {
    case "ready":
    case "unauthorized":
    case "failed":
      report(reason);
  }
}`,
  notStanding: `type Phase = "idle" | "sending" | "sent" | "failed";
export const busy = (phase: Phase) => phase === "idle" || phase === "sending";
export function label(phase: Phase) {
  switch (phase) {
    case "idle": return "待機";
    default: return "その他";
  }
}
export const phases = (phase: Phase, listed: ReadonlySet<Phase>) => listed.has(phase);
export const text = (value: string) => value === "unauthorized" || value === "consent_required";`,
  separateValues: `export const either = (left: Standing, right: Standing) => left === "unauthorized" || right === "consent_required";
export const single = (reason: Standing) => reason === "unauthorized";
export const mixed = (reason: Standing, enabled: boolean) => enabled || reason === "unauthorized";
export const both = (left: Result, right: Result) => left.kind !== "failed" && right.kind !== "ready";`,
};

const sampleFile = (name) => `apps/client/app/zz-${name}.ts`;
const outsideFile = "apps/client/zz-outside.ts";
const virtualFiles = new Map([
  ...Object.entries(SAMPLES).map(([name, source]) => [path.join(root, sampleFile(name)), `${PRELUDE}${source}\n`]),
  [path.join(root, outsideFile), `type Standing = "ready" | "unauthorized" | "failed";\nexport const f = (reason: Standing) => reason === "ready" || reason === "failed";\n`],
]);
const checked = nonExhaustiveUnionBranches({ root, virtualFiles });
const repositoryFindings = checked.findings.filter(({ file }) => !file.startsWith("apps/client/app/zz-"));

function sampleLabels(name) {
  assert.ok(checked.files.includes(sampleFile(name)), `${name} の見本を読めていない`);
  return checked.findings.filter(({ file }) => file === sampleFile(name))
    .map(({ line, kind, value, members }) => [line - PRELUDE_LINES, kind, value, ...members].join(":"));
}

test("apps/client は利用者の立場（ログイン切れ・再同意待ち・メンテナンスなど）を含む値を、一部だけ分けて残りを既定へ落とさない（non-exhaustive-union-branch）", () => {
  for (const file of ["apps/client/app/organization-http.ts", "apps/client/app/home-recent-runs/components.tsx", "apps/client/app/app-shell-hooks.ts"]) {
    assert.ok(checked.files.includes(file), `${file} を読めていない`);
  }
  const unreviewed = repositoryFindings.filter((finding) => REVIEWED_BRANCHES[finding.file]?.[findingKey(finding)] === undefined);
  assert.deepEqual(unreviewed.map(explainNonExhaustiveUnionBranch), []);
  const reasons = Object.entries(REVIEWED_BRANCHES).flatMap(([file, entries]) => Object.entries(entries).map(([key, { reason }]) => `${file} ${key}: ${reason}`));
  assert.deepEqual(countByKey(repositoryFindings), reviewedCounts(),
    `そのままでよいと確かめた箇所の件数は REVIEWED_BRANCHES と一致させる（増やさない、直したら減らす）。確かめた理由:\n${reasons.join("\n")}`);
});

test("HIRANO-784 の修正前の形（メンテナンスがログイン切れに落ちた Session の確認）を止める", () => {
  assert.deepEqual(sampleLabels("maintenanceBeforeFix"), ["3:comparison-chain:session.kind:error:consent_required"]);
});

test("HIRANO-790 の修正前の形（同意待ちを読み込み中に寄せたホームの最近の結果）を止める", () => {
  assert.deepEqual(sampleLabels("recentRunsBeforeFix"), ["2:comparison-chain:reason:unauthorized:consent_required:identity_mismatch"]);
});

test("すべての値を並べた switch と satisfies Record の表、1つを先に分けた後の残りの switch は通す", () => {
  assert.deepEqual(sampleLabels("exhaustive"), []);
});

test("同じ意味の別の書き方（左右の入れ替え・==・括弧・添字・定数・?.・分割代入・間に別の条件・!== と &&・否定・型の表明）も止める", () => {
  assert.deepEqual(sampleLabels("sameMeaning"), [
    "5:comparison-chain:result.kind:unauthorized:consent_required",
    "6:comparison-chain:result.kind:unauthorized:consent_required",
    "7:comparison-chain:result.kind:unauthorized:consent_required",
    "8:comparison-chain:result.kind:unauthorized:consent_required",
    "9:comparison-chain:maybe.kind:unauthorized:consent_required",
    "10:comparison-chain:kind:unauthorized:consent_required",
    "11:comparison-chain:result.kind:unauthorized:consent_required",
    "12:comparison-chain:result.kind:unauthorized:consent_required",
    "13:comparison-chain:result.kind:unauthorized:consent_required",
    "14:comparison-chain:result.kind:unauthorized:failed",
  ]);
});

test("一部の値だけの Set・配列で分ける形（has・includes・indexOf）を止める", () => {
  assert.deepEqual(sampleLabels("lists"), ["3:partial-list:result.kind", "4:partial-list:reason", "5:partial-list:reason", "6:partial-list:reason"]);
});

test("case の足りない switch を、default の有無にかかわらず止める", () => {
  assert.deepEqual(sampleLabels("switches"), ["2:open-switch:reason:consent_required:failed", "9:open-switch:reason:consent_required"]);
});

test("利用者の立場を含まない値・ただの文字列・別々の値の比較・1つだけの比較・画面の外のファイルは見ない", () => {
  assert.deepEqual(sampleLabels("notStanding"), []);
  assert.deepEqual(sampleLabels("separateValues"), []);
  assert.ok(!checked.files.includes(outsideFile));
});

test("説明は足りない値と直し方を示す", () => {
  const messages = ["maintenanceBeforeFix", "lists", "switches"].map((name) => explainNonExhaustiveUnionBranch(checked.findings.find(({ file }) => file === sampleFile(name))));
  assert.match(messages[0], /^apps\/client\/app\/zz-maintenanceBeforeFix\.ts:\d+ session\.kind の error・consent_required だけを比較の並びでまとめ/u);
  assert.match(messages[1], /result\.kind を一部の値だけの一覧/u);
  assert.match(messages[2], /reason の switch に consent_required・failed の case がない/u);
  for (const message of messages) assert.match(message, /as const satisfies Record<値の型, 扱い>/u);
});
