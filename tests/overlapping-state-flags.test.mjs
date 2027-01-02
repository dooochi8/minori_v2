import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { explainOverlappingStateFlags, overlappingStateFlags } from "../scripts/overlapping-state-flags.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const REVIEWED_FLAGS = {
  "apps/client/app/mail-compose/editor-handoff.ts": { kind: "parallel-flags", flags: ["preserve", "enteredResult"], reason: "preserve は作り直しのときに利用者が選んだ引き継ぎ、enteredResult は受け付けた結果の画面へ移ったか。どの組み合わせも起きる" },
  "apps/client/app/shared-form/persistent-editor-model.ts": { kind: "parallel-flags", flags: ["[UNSAVED]", "[EDIT_BEFORE_RELOAD]"], reason: "いまの欄が未保存かと、読み直す前の入力を退避してあるか。別々に立ち、両方立つこともある" },
};

const SAMPLES = {
  deletionGateBeforeFix: `type GateState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly request: string; readonly failed?: boolean }
  | { readonly kind: "cancelling" };
export type { GateState };`,
  externalAiBeforeFix: `type SettingsState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly record: string; readonly confirming: boolean; readonly withdrawing: boolean; readonly failed: boolean };
export type { SettingsState };`,
  held: `import { useReducer, useState } from "react";
import { useHandlerState } from "./platform/use-handler-state.js";
import { useKeyedState } from "./platform/use-keyed-state.js";
interface Card { readonly loading: boolean; readonly failed: boolean }
interface Draft { readonly saving: boolean; readonly stale: boolean | null }
interface Row { readonly open?: true }
type Panel = { readonly busy: boolean; readonly sent: boolean | undefined };
export function useAll(initial: Card) {
  return [
    useReducer((state: Card) => state, initial),
    useState<Draft | null>(null),
    useHandlerState<Row>({}),
    useKeyedState<Panel>("key", { busy: false, sent: undefined }),
  ];
}`,
  otherShapes: `export type WithText = "idle" | { readonly kind: "ready"; readonly saving?: boolean } | { readonly kind: "failed" };
export type Mapped = { readonly kind: "idle" } | ({ readonly kind: "ready" } & Record<"mappedSaving" | "mappedFailed", boolean>);
export type OnlyTrue = { readonly kind: "idle" } | { readonly kind: "ready"; readonly saving: true | undefined; readonly failed: true | null };
export type Props = { readonly kind: "link"; readonly busy?: boolean; readonly failed?: boolean } | { readonly kind: "button" };
export const label = (state: { readonly kind: "idle" } | { readonly kind: "ready"; readonly late?: boolean }) => state.kind;`,
  single: `import { useState } from "react";
type Save =
  | { readonly kind: "ready"; readonly save: "idle" | "saving" | "failed"; readonly editable: boolean }
  | { readonly kind: "failed"; readonly message?: string; readonly retryable: true; readonly final: false };
interface Options { readonly enabled: boolean; readonly compact: boolean }
export function usePanel(options: Options) {
  const [open, setOpen] = useState(false);
  const [save, setSave] = useState<Save>({ kind: "ready", save: "idle", editable: options.enabled });
  return { open, setOpen, save, setSave };
}`,
};

const sampleFile = (name) => `apps/client/app/zz-${name}.ts`;
const virtualFiles = new Map(Object.entries(SAMPLES).map(([name, source]) => [path.join(root, sampleFile(name)), `${source}\n`]));
const checked = overlappingStateFlags({ root, virtualFiles });

function sampleLabels(name) {
  assert.ok(checked.files.includes(sampleFile(name)), `${name} の見本を読めていない`);
  return checked.findings.filter(({ file }) => file === sampleFile(name)).map(({ line, kind, flags }) => [line, kind, ...flags].join(":")).sort();
}

test("apps/client の画面の状態は、同時に起きない印を真偽値で並べず、省略できる印も置かない（overlapping-state-flags）", () => {
  for (const file of ["apps/client/app/home-favorites/hooks.ts", "apps/client/app/ai-keys/card-state.ts", "apps/client/app/routes/login.tsx"]) {
    assert.ok(checked.files.includes(file), `${file} を読めていない`);
  }
  const found = checked.findings.filter(({ file }) => !file.startsWith("apps/client/app/zz-"));
  const reviewed = ({ file, kind, flags }) => kind === REVIEWED_FLAGS[file]?.kind && flags.join() === REVIEWED_FLAGS[file].flags.join();
  assert.deepEqual(found.filter((finding) => !reviewed(finding)).map(explainOverlappingStateFlags), []);
  assert.deepEqual(found.filter(reviewed).map(({ file }) => file).sort(), Object.keys(REVIEWED_FLAGS).sort(),
    `独立した印と確かめた箇所だけを REVIEWED_FLAGS に置く（直したら消す）。確かめた理由:\n${Object.entries(REVIEWED_FLAGS).map(([file, { reason }]) => `${file}: ${reason}`).join("\n")}`);
});

test("#430 の修正前の形（読み込み済みの形に省略できる failed を足した）を止める", () => {
  assert.deepEqual(sampleLabels("deletionGateBeforeFix"), ["3:optional-flag:failed"]);
});

test("#432 の修正前の形（確認中・取り消し中・失敗を別々の真偽値にした）を止める", () => {
  assert.deepEqual(sampleLabels("externalAiBeforeFix"), ["3:parallel-flags:confirming:withdrawing:failed"]);
});

test("kind のない状態も、useState・useReducer・useHandlerState・useKeyedState が持つなら止める（null・undefined を含む真偽値と、true だけの省略できる印も）", () => {
  assert.deepEqual(sampleLabels("held"), ["4:parallel-flags:loading:failed", "5:parallel-flags:saving:stale", "6:optional-flag:open", "7:parallel-flags:busy:sent"]);
});

test("文字列の混ざる union・写像型の欄・true だけで無いことを許す欄・部品の props の union・名前のない union も、1つの形に1件で止める", () => {
  assert.deepEqual(sampleLabels("otherShapes"), ["1:optional-flag:saving", "2:parallel-flags:mappedSaving:mappedFailed", "3:parallel-flags:saving:failed", "4:parallel-flags:busy:failed", "5:optional-flag:late"]);
});

test("真偽値が1つの形・決まった値の印・真偽値でない省略できる欄・状態でない型・別々の useState は通す", () => {
  assert.deepEqual(sampleLabels("single"), []);
});

test("説明は印の名前と直し方を示す", () => {
  const messages = ["deletionGateBeforeFix", "externalAiBeforeFix"].map((name) => explainOverlappingStateFlags(checked.findings.find(({ file }) => file === sampleFile(name))));
  assert.match(messages[0], /^apps\/client\/app\/zz-deletionGateBeforeFix\.ts:3 状態の形に、省略できる印 failed がある/u);
  assert.match(messages[1], /真偽値の confirming・withdrawing・failed が並んでいる/u);
  for (const message of messages) assert.match(message, /1つの値/u);
});
