import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { explainNonExhaustiveUnionBranch, nonExhaustiveUnionBranches } from "../scripts/non-exhaustive-union-branch.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const REVIEWED_DROPPED_STANDING = {
  "apps/client/app/ai-results/hooks.ts": { value: "current.reason", into: "loading", count: 1, reason: "利用者が読み直しを押したときに、前の失敗の表示をやめて読み込みからやり直す。理由は読み直した結果で決まる" },
};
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
    !(result.kind === "unauthorized") && !(result.kind === "failed"),
    (result.kind === "unauthorized" && Math.random() > 2) || result.kind === "failed",
    ((result.kind === "unauthorized" || result.kind === "failed") as boolean) || result.kind === "ready",
  ];
}
export const generic = <T extends Standing>(reason: T) => reason === "unauthorized" || reason === "failed";
export const genericOwner = <T extends Result>(result: T) => result.kind === "unauthorized" || result.kind === "failed";
export const sessionChanged = (code: "session_changed" | "sent" | "failed") => code === "sent" || code === "failed";
export const halfConditional = (reason: Standing, x: boolean) => (reason !== "unauthorized" || x) && reason !== "failed";
export const negatedConditional = (reason: Standing, x: boolean) => !(reason === "unauthorized" && x) && reason !== "failed";
export const negatedGroup = (reason: Standing) => !(reason === "unauthorized" || reason === "failed") && reason !== "ready";`,
  narrowed: `type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "error"; reason: "unauthorized" | "forbidden" | "failed" }>;
export const both = (state: State) => state.kind === "error" && (state.reason === "unauthorized" || state.reason === "forbidden");
export const neither = (state: State) => state.kind === "error" && state.reason !== "unauthorized" && state.reason !== "forbidden";
export const spread = (state: State) => (state.kind === "error" && state.reason === "unauthorized") || (state.kind === "error" && state.reason === "forbidden");
export const maybe = (state: State | undefined) => state?.kind === "error" && (state.reason === "unauthorized" || state.reason === "forbidden");
export function afterUnauthorized(state: State, listed: ReadonlySet<string>) {
  if (state.kind !== "error") return "loading";
  if (state.reason === "unauthorized") return "login";
  if (listed.has(state.reason)) return "listed";
  switch (state.reason) {
    case "forbidden": return "forbidden";
    default: return "error";
  }
}
export function received(state: State, listed: ReadonlySet<string>) {
  if (state.kind !== "error" || state.reason === "unauthorized") return [];
  const direct = state.reason;
  const { reason } = state;
  const { reason: renamed } = state;
  const copied = state;
  const { reason: second } = copied;
  return [listed.has(direct), listed.has(reason), listed.has(renamed), listed.has(copied.reason), listed.has(second)];
}
export function afterGuard(code: string, value: unknown, isStanding: (input: unknown) => input is Standing) {
  if (!isStanding(code) || !isStanding(value)) return [];
  return [code === "unauthorized" || code === "failed", value === "unauthorized" || value === "failed"];
}`,
  lists: `const ENTRIES: ReadonlySet<Standing> = new Set<Standing>(["unauthorized", "consent_required"]);
const LISTED: readonly Standing[] = ["unauthorized", "consent_required"];
export const inSet = (result: Result) => ENTRIES.has(result.kind);
export const inArray = (reason: Standing) => LISTED.includes(reason);
export const indexed = (reason: Standing) => LISTED.indexOf(reason) >= 0;
export const optional = (reason: Standing, entries?: ReadonlySet<Standing>) => entries?.has(reason);
export const inText = (message: string, reason: Standing) => message.includes(reason);
export const inGenericText = <T extends string>(message: T, reason: Standing) => message.includes(reason);
export const inOptionalText = (message: string | undefined, reason: Standing) => message?.includes(reason);
export const inTextOrArray = (listed: string | readonly string[], reason: Standing) => listed.includes(reason);`,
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
  imageDetailBeforeFix: `import type { AiRunDetailState } from "./ai-results/hooks.js";
export function opened(detail: { readonly state: AiRunDetailState }, runId: string) {
  let state: Readonly<{ kind: "loading" | "ready" | "unknown"; runId: string }>;
  if (detail.state.kind === "loading") state = { kind: "loading", runId };
  else if (detail.state.kind === "ready" && detail.state.run.runId === runId) state = { kind: "ready", runId };
  else if (detail.state.kind === "ready") state = { kind: "loading", runId };
  else state = { kind: "unknown", runId };
  return state;
}`,
  homeAppsBeforeFix: `import type { FeatureAvailability } from "./feature-availability.js";
export function situationOf(features: FeatureAvailability) {
  if (features.kind === "failed" || features.kind === "consent_required") return { kind: "status_failed" };
  return { kind: "checking" };
}`,
  droppedStandings: `type Reason = "unauthorized" | "consent_required" | "failed";
type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "ready"; id: string }> | Readonly<{ kind: "error"; reason: Reason }>;
export const ternary = (state: State) => state.kind === "ready" ? { kind: "ready" } : { kind: "unknown" };
export const negated = (state: State) => !(state.kind !== "error") && { kind: "unknown" };
export const either = (state: State) => state.kind !== "error" || { kind: "unknown" };
export function earlyReturn(state: State) {
  if (state.kind === "loading" || state.kind === "ready") return null;
  return { kind: "unknown" };
}
export function switched(state: State) {
  switch (state.kind) {
    case "loading": return { kind: "loading" };
    case "ready":
    case "error": return { kind: "unknown" };
  }
}
export function defaulted(state: State) {
  switch (state.kind) {
    case "loading": return { kind: "loading" };
    default: return { kind: "unknown" };
  }
}
export const nested = (view: Readonly<{ state: State | undefined }>) => view.state?.kind === "error" ? { kind: "unknown" as const } : null;
export const swapped = (state: State, enabled: boolean) => "error" === state["kind"] && enabled ? { "kind": "unknown" } : null;
export function afterNullCheck(state: State | null) {
  if (state === null) return null;
  return state.kind === "error" ? { kind: "unknown" } : null;
}
export const nullInside = (state: State | null) => state !== null && state.kind === "error" ? { kind: "unknown" } : null;
export const truthyInside = (state: State | null) => state && state.kind === "error" ? { kind: "unknown" } : null;
export function missingOrOther(state: State | null) {
  if (!state || state.kind !== "error") return null;
  return { kind: "unknown" };
}
export function skipped(states: readonly State[]) {
  for (const state of states) {
    if (state.kind !== "error") continue;
    return { kind: "unknown" };
  }
  return null;
}
export const listed = (state: State) => state.kind === "loading" || state.kind === "error" ? { kind: "unknown" } : null;
export const unlisted = (state: State) => state.kind !== "loading" && state.kind !== "error" ? null : { kind: "unknown" };
export const missing = (state: State | null) => state === null || state.kind === "error" ? { kind: "unknown" } : null;
export function returnedElsewhere(state: State) {
  if (state.kind === "ready") return state;
  return { kind: "unknown" };
}
export function elseLeaves(state: State, log: () => void) {
  if (state.kind === "error") { log(); } else { return null; }
  return { kind: "unknown" };
}
export function otherBranch(state: State) {
  if (state.kind === "error") return { kind: "unknown" };
  else return state;
}
export function otherCase(state: State) {
  switch (state.kind) {
    case "error": return { kind: "unknown" };
    default: return state;
  }
}
export function replaced(state: State) {
  if (state.kind === "error") state = { kind: "loading" };
  return null;
}
export const sameName = (state: State, other: Readonly<{ state: string }>) => state.kind === "error" ? { kind: "unknown", state: other.state } : null;
export function taken(row: Readonly<{ state: State }>) {
  const { state } = row;
  return state.kind === "error" ? { kind: "unknown" } : null;
}
export function testedFirst(state: State | null, log: (text: string) => void) {
  if (state) log("ready");
  log(state ? "some" : "none");
  return state?.kind === "error" ? { kind: "unknown" } : null;
}
export function watched(read: () => State | null, set: (next: object) => void) {
  let state = read();
  while (state) { if (state.kind === "error") set({ kind: "unknown" }); state = null; }
}
export function returnedInElse(state: State) {
  if (state.kind === "loading") return null;
  else if (state.kind === "ready") return state;
  return { kind: "unknown" };
}
export function onlyNamed(state: State, row: Readonly<{ state: string }>, show: (shown: { state: string }, text: string) => void) {
  const { state: text } = row;
  const next: typeof state | { kind: "unknown" } | null = state.kind === "error" ? { kind: "unknown" } : null;
  show(row as { state: string }, text);
  return next;
}
export function returnedInside(state: State, busy: boolean, log: () => void) {
  if (busy) { if (state.kind === "ready") return state; log(); }
  if (state.kind !== "error") return null;
  return { kind: "unknown" };
}`,
  droppedInElement: `type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "error"; reason: "unauthorized" | "failed" }>;
declare function Card(props: Readonly<{ state: object }>): null;
export const shown = (state: State) => state.kind === "error" ? <Card state={{ kind: "unknown" }} /> : null;`,
  keptStandings: `type Reason = "unauthorized" | "consent_required" | "failed";
type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "ready"; id: string }> | Readonly<{ kind: "error"; reason: Reason }>;
type Phase = Readonly<{ kind: "idle" }> | Readonly<{ kind: "failed"; step: "send" | "read" }>;
export const copied = (state: State) => state.kind === "error" ? { kind: "unknown", reason: state.reason } : null;
export const asked = (state: State) => state.kind === "error" && state.reason === "failed" ? { kind: "unknown" } : null;
export const handed = (state: State, view: (state: State) => object) => state.kind === "error" ? { kind: "unknown", view: view(state) } : null;
export function told(state: State, tell: (reason: Reason) => void) {
  if (state.kind !== "error") return null;
  tell(state.reason);
  return { kind: "unknown" };
}
export function toldInCase(state: State, tell: (reason: Reason) => void) {
  switch (state.kind) {
    case "loading":
    case "ready": return { kind: "ready" };
    case "error":
      tell(state.reason);
      return { kind: "unknown" };
  }
}
export function broken(state: State, set: (next: object) => void) {
  switch (state.kind) {
    case "error": set({ kind: "failed", reason: state.reason }); break;
    case "loading": { set({ kind: "waiting" }); break; }
    case "ready": if (state.id === "") { return; } else { break; }
    default: set({ kind: "opened" });
  }
}
export function toldBefore(state: State, tell: (reason: Reason) => void) {
  if (state.kind === "error") tell(state.reason);
  if (state.kind === "error") return { kind: "unknown" };
  return null;
}
export function toldAfter(state: State, set: (next: object) => void, tell: (reason: Reason) => void) {
  if (state.kind !== "error") return;
  set({ kind: "unknown" });
  tell(state.reason);
}
export function toldAndLeft(state: State, closed: boolean, set: (next: object) => void, tell: (reason: Reason) => void) {
  if (state.kind !== "error") return;
  set({ kind: "unknown" });
  if (closed) { tell(state.reason); return; }
  tell("failed");
}
export function othersLeft(state: State) {
  if (state.kind === "loading") return null;
  else if (state.kind === "error") return null;
  return { kind: "opened" };
}
export function othersLeftInside(state: State) {
  if (state.kind === "loading") return null;
  else { if (state.kind === "error") return null; }
  return { kind: "opened" };
}
export function leftInThen(state: State) {
  if (state.kind !== "loading") { if (state.kind === "error") return null; } else return null;
  return { kind: "opened" };
}
export function everyReason(state: State) {
  switch (state.kind) {
    case "loading": return { kind: "loading" };
    case "error":
      switch (state.reason) { case "unauthorized": return null; case "consent_required": return { kind: "asking" }; case "failed": return { kind: "retry" }; }
    case "ready": return { kind: "opened" };
  }
}
export function leftEitherWay(state: State, busy: boolean, set: (next: object) => void) {
  switch (state.kind) {
    case "error": if (busy) { return; } else { break; }
    default: set({ kind: "opened" });
  }
}
export const indexed = (states: Readonly<Record<string, State>>, id: string) => states[id]?.kind === "error" ? { kind: "unknown", reason: states[id].reason } : null;
export const called = (read: () => State) => read().kind === "error" ? { kind: "unknown", state: read() } : null;
export const withoutStanding = (state: State) => state.kind === "ready" ? { kind: "opened", id: state.id } : null;
export const undecided = (state: State, enabled: boolean) => state.kind === "error" || enabled ? { kind: "opened" } : null;
export const otherUnion = (phase: Phase) => phase.kind === "failed" ? { kind: "unknown" } : null;
export const later = (state: State) => state.kind === "error" ? () => ({ kind: "unknown" }) : null;`,
  separateValues: `export const either = (left: Standing, right: Standing) => left === "unauthorized" || right === "consent_required";
export const single = (reason: Standing) => reason === "unauthorized";
export const mixed = (reason: Standing, enabled: boolean) => enabled || reason === "unauthorized";
export const both = (left: Result, right: Result) => left.kind !== "failed" && right.kind !== "ready";`,
};

const sampleFile = (name) => `apps/client/app/zz-${name}.${name.endsWith("Element") ? "tsx" : "ts"}`;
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
  const reviewed = ({ file, kind, value, into }) => kind === "dropped-standing" && value === REVIEWED_DROPPED_STANDING[file]?.value && into === REVIEWED_DROPPED_STANDING[file]?.into;
  assert.deepEqual(repositoryFindings.filter((found) => !reviewed(found)).map(explainNonExhaustiveUnionBranch), []);
  for (const [file, { count, reason }] of Object.entries(REVIEWED_DROPPED_STANDING)) {
    assert.equal(repositoryFindings.filter((found) => found.file === file && reviewed(found)).length, count, `${file}：確かめた件数と一致させる（増やさない、直したら減らす）。確かめた理由：${reason}`);
  }
});

test("HIRANO-784 の修正前の形（メンテナンスがログイン切れに落ちた Session の確認）を止める", () => {
  assert.deepEqual(sampleLabels("maintenanceBeforeFix"), ["3:comparison-chain:session.kind:error:consent_required"]);
});

test("HIRANO-790 の修正前の形（同意待ちを読み込み中に寄せたホームの最近の結果）を止める", () => {
  assert.deepEqual(sampleLabels("recentRunsBeforeFix"), ["2:comparison-chain:reason:unauthorized:consent_required:identity_mismatch"]);
});

test("HIRANO-790 の修正前の形（画像の結果が、同意待ちを含む読み取りの失敗を理由も見ずに不明にした）を止める", () => {
  assert.deepEqual(sampleLabels("imageDetailBeforeFix"), ["7:dropped-standing:detail.state.reason:consent_required:forbidden:identity_mismatch:identity_unavailable:invalid:not_found:unauthorized:unavailable"]);
});

test("HIRANO-793 の修正前の形（ホームで、機能一覧の同意待ちを取得の失敗に寄せた）を、比較の並びとして止める", () => {
  assert.deepEqual(sampleLabels("homeAppsBeforeFix"), ["3:comparison-chain:features.kind:failed:consent_required"]);
});

test("理由を読まずに別の状態へ変える形を、条件の書き方（?:・&&・||・先に抜ける if・switch・default・?.・添字・引用符つきの kind・null の確認・ループの continue・別の条件との組み合わせ）によらず止める", () => {
  assert.deepEqual(sampleLabels("droppedStandings"), [3, 4, 5, 8, 14, 20, 23, 24, 27, 29, 30, 33, 38, 42, 43, 44, 47, 51, 54, 59, 64, 67, 70, 75, 79, 84, 88, 95].map((line) => `${line}:dropped-standing:${line === 23 ? "view.state" : "state"}.reason:consent_required:failed:unauthorized`));
  assert.deepEqual(sampleLabels("droppedInElement"), ["3:dropped-standing:state.reason:failed:unauthorized"]);
});

test("理由を写す・理由で分ける・理由を前か後で知らせる形、break で終わる switch のほかの case、立場を含まない失敗・失敗と決まっていない所は通す", () => {
  assert.deepEqual(sampleLabels("keptStandings"), []);
});

test("すべての値を並べた switch と satisfies Record の表、1つを先に分けた後の残りの switch は通す", () => {
  assert.deepEqual(sampleLabels("exhaustive"), []);
});

test("同じ意味の別の書き方（左右の入れ替え・==・括弧・添字・定数・?.・分割代入・間に別の条件・!== と &&・否定・型の表明・片側だけ別の条件つき・型引数）も止める", () => {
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
    "15:comparison-chain:result.kind:unauthorized:failed",
    "16:comparison-chain:result.kind:unauthorized:failed",
    "17:comparison-chain:result.kind:unauthorized:failed:ready",
    "20:comparison-chain:reason:unauthorized:failed",
    "21:comparison-chain:result.kind:unauthorized:failed",
    "22:comparison-chain:code:sent:failed",
    "23:comparison-chain:reason:unauthorized:failed",
    "24:comparison-chain:reason:unauthorized:failed",
    "25:comparison-chain:reason:unauthorized:failed:ready",
  ]);
});

test("先に分けて絞られた後の値（union の一部の形だけが持つ値、const や分割代入で受けた値）と、型ガードで絞った値も止める", () => {
  assert.deepEqual(sampleLabels("narrowed"), [
    "2:comparison-chain:state.reason:unauthorized:forbidden",
    "3:comparison-chain:state.reason:unauthorized:forbidden",
    "4:comparison-chain:state.reason:unauthorized:forbidden",
    "5:comparison-chain:state.reason:unauthorized:forbidden",
    "9:partial-list:state.reason",
    "10:open-switch:state.reason:failed",
    "22:partial-list:direct",
    "22:partial-list:reason",
    "22:partial-list:renamed",
    "22:partial-list:copied.reason",
    "22:partial-list:second",
    "26:comparison-chain:code:unauthorized:failed",
    "26:comparison-chain:value:unauthorized:failed",
  ]);
});

test("一部の値だけの Set・配列で分ける形（has・includes・indexOf）を止め、文字列の中を探す includes は通す", () => {
  assert.deepEqual(sampleLabels("lists"), ["3:partial-list:result.kind", "4:partial-list:reason", "5:partial-list:reason", "6:partial-list:reason", "10:partial-list:reason"]);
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
  const messages = ["maintenanceBeforeFix", "lists", "switches", "imageDetailBeforeFix"].map((name) => explainNonExhaustiveUnionBranch(checked.findings.find(({ file }) => file === sampleFile(name))));
  assert.match(messages[0], /^apps\/client\/app\/zz-maintenanceBeforeFix\.ts:\d+ session\.kind の error・consent_required だけを比較の並びでまとめ/u);
  assert.match(messages[1], /result\.kind を一覧（Set・配列など）にあるかどうかで分けていて/u);
  assert.match(messages[2], /reason の switch に consent_required・failed の case がない/u);
  assert.match(messages[3], /detail\.state\.reason を読まずに、consent_required・.*・unavailable のどれでも同じ状態 unknown へ変えている/u);
  for (const message of messages.slice(0, 3)) assert.match(message, /as const satisfies Record<値の型, 扱い>/u);
  assert.match(messages[3], /理由を新しい状態へ写すか/u);
});
