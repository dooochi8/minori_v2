import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { explainRecoveryOutsideTable, recoveriesOutsideTable } from "../scripts/recovery-outside-table.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const PRELUDE = `import { useEffect, type ReactNode } from "react";
import { RefusedRunGuide, TextRecoveryGuide } from "./acceptance-recovery/guide.js";
import { ACCEPTANCE_RECOVERY, textUnknownMessage, type ImageRecovery, type TextRecovery } from "./acceptance-recovery/table.js";
import type { AcceptanceRelease } from "./acceptance-recovery/use-release.js";
import { useStartOver } from "./acceptance-recovery/use-start-over.js";
import type { ImageGenerationState } from "./image-generation/model.js";
import type { TextRunState, useTextGeneration } from "./text-generation/hooks.js";
type Generation = ReturnType<typeof useTextGeneration>;
export type { AcceptanceRelease, Generation, ImageGenerationState, ImageRecovery, ReactNode, TextRecovery, TextRunState };
export { textUnknownMessage, RefusedRunGuide, TextRecoveryGuide, useEffect, useStartOver };
`;
const PRELUDE_LINES = PRELUDE.split("\n").length - 1;

const SAMPLES = {
  imageBeforeFix: `export const Panel = ({ state, refresh }: { state: ImageGenerationState; refresh: () => void }) => <div>
  {state.kind === "unknown" ? <p>
    {state.runId === null ? "履歴を確認してください。" : <button type="button" onClick={refresh}>状態を再確認</button>}
  </p> : null}
</div>;`,
  mailBeforeFix: `export function noticeAction(state: TextRunState) {
  switch (state.kind) {
    case "observation_failed": return { kind: "retry", button: "実行結果を再確認" };
    case "acceptance_unknown": return { kind: "recovery", button: "同じ内容で受付を確認" };
    default: return null;
  }
}`,
  yourokuBeforeFix: `export function Screen({ generation, unknownRecovery }: { generation: Generation; unknownRecovery: "confirm" | "discard" | null }) {
  function confirmUnknown() { generation.confirmUnknown(); }
  const discard = () => { generation.discardUnknown(); };
  return <>
    {unknownRecovery === "confirm" ? <button type="button" onClick={confirmUnknown}>同じ内容で受付を確認</button> : null}
    {unknownRecovery === "discard" ? <button type="button" onClick={() => { discard(); }}>受付情報を解除</button> : null}
  </>;
}`,
  formBeforeFix: `export function card(generation: Generation, Card: (props: { confirm: object }) => ReactNode) {
  return <Card confirm={{ disabled: false, onPress: () => generation.confirmUnknown() }} />;
}`,
  releaseSteps: `export const ask = (release: AcceptanceRelease) => <button type="button" onClick={release.ask}>解除</button>;
export const confirm = (release: AcceptanceRelease) => <button type="button" onClick={() => release.confirmation.release()}>解除する</button>;`,
  sameMeaning: `export function shapes(state: TextRunState, press: () => void) {
  const unknown = state.kind === "acceptance_unknown";
  return [
    unknown && <button onClick={press} />,
    !unknown ? null : <button onClick={press} />,
    state.kind !== "acceptance_unknown" || <a href="/runs">履歴</a>,
    ["idle", "acceptance_unknown"].includes(state.kind) ? { onPress: press } : null,
    state.kind === "idle" || state.kind === "acceptance_unknown" ? <button onClick={press} /> : null,
    { idle: null, acceptance_unknown: <button onClick={press} /> },
  ];
}
export function afterReturn(state: TextRunState, press: () => void) {
  if (state.kind !== "acceptance_unknown") return null;
  return <button onClick={press} />;
}
export function otherwise(state: TextRunState, press: () => void) {
  if (state.kind !== "acceptance_unknown") press();
  else return <button onClick={press} />;
  return null;
}
export function fallsThrough(state: TextRunState, press: () => void) {
  switch (state.kind) {
    case "acceptance_unknown":
    case "error": return <button onClick={press} />;
    default: return null;
  }
}`,
  recoveryValue: `export const shown = (recovery: TextRecovery | null, press: () => void) => [
  recovery ? <button onClick={press} /> : null,
  recovery === null ? null : <button onClick={press} />,
  recovery !== null && <button onClick={press} />,
];`,
  tableReads: `export const first = (recovery: TextRecovery) => recovery.operations.length;
export const second = ({ operations }: ImageRecovery) => operations.length;
export const third = (recovery: TextRecovery) => recovery["operations"].length;
export const fourth = (recovery: TextRecovery) => [recovery.message, recovery.focus];
export const fifth = () => ACCEPTANCE_RECOVERY.mail.refusedRun;
export function reason(state: TextRunState) {
  return state.kind === "acceptance_unknown" ? state.situation : null;
}`,
  throughTable: `export function Screen({ generation, release, state }: { generation: Generation; release: AcceptanceRelease; state: TextRunState }) {
  const message = state.kind === "acceptance_unknown" ? textUnknownMessage("geki", state) : "";
  return <section className={generation.recovery === null ? undefined : "card"}>
    <p>{message}</p>
    <TextRecoveryGuide recovery={generation.recovery} confirm={{ locked: false, onPress: () => generation.confirmUnknown() }} release={{ locked: false, onPress: release.ask }} />
    {state.kind === "acceptance_unknown" ? <TextRecoveryGuide recovery={generation.recovery} confirm={{ locked: false, onPress: () => generation.confirmUnknown() }} release={{ locked: false, onPress: release.ask }} /> : null}
  </section>;
}`,
  imageStates: `export const conflicted = (state: ImageGenerationState, press: () => void) => state.kind === "failed" && state.refusal.kind === "conflict" ? <button onClick={press} /> : null;
export const closed = (state: ImageGenerationState, press: () => void) => state.kind === "unreadable" ? <button onClick={press} /> : null;`,
  indirectParts: `function Panel({ press }: { press: () => void }) { return <section><button onClick={press} /></section>; }
function actions(press: () => void) { return <button onClick={press} />; }
const isUnknown = (state: TextRunState) => state.kind === "acceptance_unknown";
export function shapes(state: TextRunState, press: () => void) {
  const action = <button onClick={press} />;
  return [
    state.kind === "acceptance_unknown" ? <Panel press={press} /> : null,
    state.kind === "acceptance_unknown" ? actions(press) : null,
    state.kind === "acceptance_unknown" ? action : null,
    isUnknown(state) ? <p><button type="submit">送る</button></p> : null,
    <p hidden={state.kind !== "acceptance_unknown"}><button onClick={press} /></p>,
  ];
}`,
  indirectSteps: `export function renamed({ confirmUnknown: retry }: Generation) { return <button onClick={() => { void retry(); }} />; }
export const passed = (generation: Generation, Card: (props: { action: object }) => ReactNode) => <Card action={generation.discardUnknown} />;
export function Automatic({ generation }: { generation: Generation }) {
  if (generation.state.kind === "acceptance_unknown") generation.discardUnknown();
  return null;
}
export function scheduled(generation: Generation, run: (step: () => void) => void) {
  run(() => { generation.discardUnknown(); });
}
function steps(generation: Generation) { return { retry: () => generation.confirmUnknown() }; }
export const elsewhere = (generation: Generation) => <button onClick={() => steps(generation).retry()} />;`,
  closing: `export const again = (generation: Generation) => <button type="button" onClick={generation.startOver}>最初から</button>;
export function Erased({ generation }: { generation: Generation }) {
  if (generation.state.kind === "error" && generation.state.reason === "forbidden") generation.startOver();
  return null;
}
export function Closed({ generation }: { generation: Generation }) {
  const startOver = useStartOver({ ready: true, firstFieldId: "first", startOver: generation.startOver });
  const wrapped = useStartOver({ ready: true, firstFieldId: "first", startOver: () => { generation.startOver(); } });
  return <><RefusedRunGuide handling="erase_and_close" organizationId="garden-1" onStartOver={startOver} /><RefusedRunGuide handling="erase_and_close" organizationId="garden-1" onStartOver={wrapped} /></>;
}
export function OwnButton({ generation }: { generation: Generation }) {
  const startOver = useStartOver({ ready: true, firstFieldId: "first", startOver: generation.startOver });
  return <button type="button" onClick={startOver}>入力に戻る</button>;
}
export function AtOnce({ generation }: { generation: Generation }) {
  const startOver = useStartOver({ ready: true, firstFieldId: "first", startOver: generation.startOver });
  useEffect(() => { startOver(); });
  return null;
}`,
  otherStates: `export const other = (state: TextRunState, delivery: "sent" | "unknown", press: () => void) => [
  state.kind === "observation_failed" ? <button onClick={press} /> : null,
  state.kind === "acceptance_unknown" ? null : <button onClick={press} />,
  delivery === "unknown" ? <button onClick={press} /> : null,
  <button disabled={state.kind === "acceptance_unknown"} onClick={press} />,
];
export const invitation = (kind: "submitting" | "unknown" | "ready", press: () => void) => kind === "unknown" ? <button onClick={press} /> : null;
export function bundled(generation: Generation, press: () => void) {
  const actions = { confirmUnknown: generation.confirmUnknown, again: press };
  return <button onClick={actions.again} />;
}
export const unrelated = ({ operations }: { operations: readonly string[] }) => operations.length;`,
};

const sampleFile = (name) => `apps/client/app/zz-${name}.tsx`;
const checked = recoveriesOutsideTable({
  root,
  virtualFiles: new Map(Object.entries(SAMPLES).map(([name, source]) => [path.join(root, sampleFile(name)), `${PRELUDE}${source}\n`])),
});

function labels(name) {
  assert.ok(checked.files.includes(sampleFile(name)), `${name} の見本を読めていない`);
  return checked.findings.filter(({ file }) => file === sampleFile(name)).map(({ line, kind }) => `${line - PRELUDE_LINES}:${kind}`);
}

test("作成画面は、受付不明のときの操作を回復の表の外で決めない（recovery-outside-table）", () => {
  for (const screen of ["text-generation/compose-form.tsx", "text-generation/structured-form.tsx", "mail-compose/components.tsx", "youroku-compose/components.tsx", "image-generation/result-panel.tsx"]) {
    assert.ok(checked.files.includes(`apps/client/app/${screen}`), `${screen} を読めていない`);
  }
  assert.deepEqual(checked.findings.filter(({ file }) => !file.startsWith("apps/client/app/zz-")).map(explainRecoveryOutsideTable), []);
});

test("画面ごとに回復を書いていた直す前の形（画像・メール返信・指導要録・共通のフォーム）を止める", () => {
  assert.deepEqual(labels("imageBeforeFix"), ["2:own-operation"]);
  assert.deepEqual(labels("mailBeforeFix"), ["2:own-operation"]);
  assert.deepEqual(labels("yourokuBeforeFix"), ["5:own-handler", "6:own-handler"]);
  assert.deepEqual(labels("formBeforeFix"), ["2:own-handler"]);
  assert.deepEqual(labels("releaseSteps"), ["1:own-handler", "2:own-handler"]);
});

test("別名・否定・一覧・早い return・続く case でも、同じ意味の分岐を止める", () => {
  assert.deepEqual(labels("sameMeaning"), [4, 5, 6, 7, 8, 9, 13, 17, 22].map((line) => `${line}:own-operation`));
  assert.deepEqual(labels("recoveryValue"), [2, 3, 4].map((line) => `${line}:own-operation`));
});

test("画像の受付の食い違いと、開けない実行でも、画面だけの操作を止める", () => {
  assert.deepEqual(labels("imageStates"), ["1:own-operation", "2:own-operation"]);
});

test("自作の部品・関数・変数・判定の関数・hidden を通しても止める", () => {
  assert.deepEqual(labels("indirectParts"), [7, 8, 9, 10, 11].map((line) => `${line}:own-operation`));
});

test("確かめ直しと解除は、名前を変えても、別の関数に包んでも、操作を待たずに呼んでも止める", () => {
  assert.deepEqual(labels("indirectSteps"), [1, 2, 4, 8, 11].map((line) => `${line}:own-handler`));
});

test("開けない結果から入力へ戻る操作は、回復の部品とフックを通したときだけ認める", () => {
  assert.deepEqual(labels("closing"), ["1:own-handler", "3:own-handler", "13:own-handler", "17:own-handler"]);
});

test("表の操作の一覧と、確かめ直しの理由を、画面で読むのを止める", () => {
  assert.deepEqual(labels("tableReads"), [1, 2, 3, 4, 4, 5, 7].map((line) => `${line}:table-read`));
});

test("回復の部品を通す画面と、受付不明ではない状態の操作は止めない", () => {
  assert.deepEqual(labels("throughTable"), []);
  assert.deepEqual(labels("otherStates"), []);
});

test("失敗の文は、場所と、表か型つきの例外へ書く直し方を伝える", () => {
  const [found] = checked.findings.filter(({ file }) => file === sampleFile("imageBeforeFix"));
  assert.match(explainRecoveryOutsideTable(found), /^apps\/client\/app\/zz-imageBeforeFix\.tsx:\d+ .*acceptance-recovery\/table\.ts の表に書き.*型つきの例外を足す$/u);
});
