import { GEKI_STAGING_FIELDS, parseGekiOutput, type GekiDraft, type GekiStagingField, type GekiStagingNotes } from "@minori/contracts";
import type { TextRunState } from "../text-generation/hooks.js";

export interface GekiCastRow {
  readonly role: string;
  readonly count: string;
  readonly description: string;
}

export interface GekiLineRow {
  readonly role: string;
  readonly text: string;
}

export interface GekiSceneRow {
  readonly narration: string;
  readonly lines: readonly GekiLineRow[];
}

export interface GekiEditorDraft {
  readonly title: string;
  readonly synopsis: string;
  readonly cast: readonly GekiCastRow[];
  readonly scenes: readonly GekiSceneRow[];
  readonly staging_notes: GekiStagingNotes;
}

export interface GekiEditor {
  readonly runId: string;
  readonly draft: GekiEditorDraft;
  readonly edited: boolean;
}

export type GekiEdit =
  | { readonly type: "title" | "synopsis"; readonly value: string }
  | { readonly type: "cast"; readonly index: number; readonly field: keyof GekiCastRow; readonly value: string }
  | { readonly type: "add_cast" }
  | { readonly type: "remove_cast"; readonly index: number }
  | { readonly type: "narration"; readonly scene: number; readonly value: string }
  | { readonly type: "line"; readonly scene: number; readonly line: number; readonly field: keyof GekiLineRow; readonly value: string }
  | { readonly type: "add_line"; readonly scene: number }
  | { readonly type: "remove_line"; readonly scene: number; readonly line: number }
  | { readonly type: "add_scene" }
  | { readonly type: "remove_scene"; readonly scene: number }
  | { readonly type: "staging"; readonly field: GekiStagingField; readonly value: string };

export const GEKI_SECTION_LABELS = {
  title: "題名",
  synopsis: "あらすじ",
  cast: "配役一覧",
  scenes: "台本",
  staging_notes: "演出・準備のメモ",
} as const;

export type GekiSection = keyof typeof GEKI_SECTION_LABELS;

export const GEKI_SECTIONS: readonly GekiSection[] = ["title", "synopsis", "cast", "scenes", "staging_notes"];

export const GEKI_STAGING_LABELS: Readonly<Record<GekiStagingField, string>> = {
  props: "小道具",
  costumes: "衣装",
  songs: "歌",
  movement: "動き",
};

export function gekiEditorFromDraft(runId: string, draft: GekiDraft): GekiEditor {
  return {
    runId,
    edited: false,
    draft: {
      title: draft.title,
      synopsis: draft.synopsis,
      cast: draft.cast.map((entry) => ({ role: entry.role, count: String(entry.count), description: entry.description })),
      scenes: draft.scenes.map((scene) => ({ narration: scene.narration, lines: scene.lines.map((line) => ({ role: line.role, text: line.text })) })),
      staging_notes: { ...draft.staging_notes },
    },
  };
}

function replaceAt<T>(items: readonly T[], index: number, update: (item: T) => T): readonly T[] {
  return items.map((item, position) => (position === index ? update(item) : item));
}

function removeAt<T>(items: readonly T[], index: number): readonly T[] {
  return items.filter((_, position) => position !== index);
}

function editDraft(draft: GekiEditorDraft, edit: GekiEdit): GekiEditorDraft {
  switch (edit.type) {
    case "title":
    case "synopsis":
      return { ...draft, [edit.type]: edit.value };
    case "cast":
      return { ...draft, cast: replaceAt(draft.cast, edit.index, (row) => ({ ...row, [edit.field]: edit.value })) };
    case "add_cast":
      return { ...draft, cast: [...draft.cast, { role: "", count: "1", description: "" }] };
    case "remove_cast":
      return draft.cast.length <= 1 ? draft : { ...draft, cast: removeAt(draft.cast, edit.index) };
    case "narration":
      return { ...draft, scenes: replaceAt(draft.scenes, edit.scene, (scene) => ({ ...scene, narration: edit.value })) };
    case "line":
      return { ...draft, scenes: replaceAt(draft.scenes, edit.scene, (scene) => ({ ...scene, lines: replaceAt(scene.lines, edit.line, (line) => ({ ...line, [edit.field]: edit.value })) })) };
    case "add_line":
      return { ...draft, scenes: replaceAt(draft.scenes, edit.scene, (scene) => ({ ...scene, lines: [...scene.lines, { role: "", text: "" }] })) };
    case "remove_line":
      return (draft.scenes[edit.scene]?.lines.length ?? 0) <= 1 ? draft
        : { ...draft, scenes: replaceAt(draft.scenes, edit.scene, (scene) => ({ ...scene, lines: removeAt(scene.lines, edit.line) })) };
    case "add_scene":
      return { ...draft, scenes: [...draft.scenes, { narration: "", lines: [{ role: "", text: "" }] }] };
    case "remove_scene":
      return draft.scenes.length <= 1 ? draft : { ...draft, scenes: removeAt(draft.scenes, edit.scene) };
    case "staging":
      return { ...draft, staging_notes: { ...draft.staging_notes, [edit.field]: edit.value } };
  }
}

export function editGeki(editor: GekiEditor, edit: GekiEdit): GekiEditor {
  const draft = editDraft(editor.draft, edit);
  return draft === editor.draft ? editor : { ...editor, draft, edited: true };
}

function headcount(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,3}$/u.test(trimmed)) return null;
  const count = Number(trimmed);
  return count >= 1 ? count : null;
}

export function gekiCastingNotices(draft: GekiEditorDraft, childrenCount: number | null): readonly string[] {
  const roles = draft.cast.map((row) => row.role.trim());
  const counts = draft.cast.map((row) => headcount(row.count));
  const speakers = new Set(draft.scenes.flatMap((scene) => scene.lines.map((line) => line.role.trim())));
  const notices: string[] = [];
  if (counts.some((count) => count === null)) notices.push("配役の人数は1以上の整数で入力してください。");
  else {
    const total = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
    if (childrenCount !== null && total !== childrenCount) notices.push(`配役の人数の合計（${total}人）が、子どもの人数（${childrenCount}人）と合っていません。`);
  }
  if (new Set(roles).size !== roles.length) notices.push("同じ役名が配役一覧に2つ以上あります。");
  if ([...speakers].some((speaker) => !roles.includes(speaker))) notices.push("台本に、配役一覧にない役名のセリフがあります。");
  if (roles.some((role) => !speakers.has(role))) notices.push("セリフのない役があります。全員に出番があるか確認してください。");
  return notices;
}

function castText(draft: GekiEditorDraft): string {
  return draft.cast.map(({ role: castName, count, description }) => `${castName}（${count}人）：${description}`).join("\n");
}

function scenesText(draft: GekiEditorDraft): string {
  return draft.scenes.map((scene, index) => [
    `【場面${index + 1}】`,
    ...(scene.narration.trim().length === 0 ? [] : [`ナレーション：${scene.narration}`]),
    ...scene.lines.map(({ role: speaker, text }) => `${speaker}「${text}」`),
  ].join("\n")).join("\n\n");
}

function stagingText(draft: GekiEditorDraft): string {
  return GEKI_STAGING_FIELDS.map((field) => `${GEKI_STAGING_LABELS[field]}：${draft.staging_notes[field]}`).join("\n");
}

export function gekiSectionText(draft: GekiEditorDraft, section: GekiSection): string {
  switch (section) {
    case "title": return draft.title;
    case "synopsis": return draft.synopsis;
    case "cast": return castText(draft);
    case "scenes": return scenesText(draft);
    case "staging_notes": return stagingText(draft);
  }
}

export function gekiScriptText(draft: GekiEditorDraft): string {
  return GEKI_SECTIONS.map((section) => `■${GEKI_SECTION_LABELS[section]}\n${gekiSectionText(draft, section)}`).join("\n\n");
}

export function gekiNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  if (current.pathname !== next.pathname) return true;
  const before = new URLSearchParams(current.search);
  const after = new URLSearchParams(next.search);
  return before.get("runId") !== after.get("runId") || before.get("organizationId") !== after.get("organizationId");
}

export function gekiAcceptedRunPush(
  acceptedRunId: string | null,
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  return acceptedRunId !== null && current.pathname === next.pathname && new URLSearchParams(next.search).get("runId") === acceptedRunId;
}

export type GekiRunView =
  | { readonly kind: "draft"; readonly runId: string; readonly draft: GekiDraft; readonly settlementPending: boolean; readonly message: string }
  | { readonly kind: "idle" | "pending" | "observation_failed" | "unknown" | "empty" | "refused" | "failed" | "cancelled" | "error"; readonly message: string };

const GEKI_ACCESS_DENIED_REASONS: readonly string[] = ["unauthorized", "forbidden", "not_found", "園と実行結果が一致しません。"];

export function gekiAccessDeniedReason(reason: string): boolean {
  return GEKI_ACCESS_DENIED_REASONS.includes(reason);
}

export function gekiRunView(state: TextRunState<"geki">): GekiRunView {
  if (state.kind === "idle") return { kind: "idle", message: "入力内容を確認してから生成してください。" };
  if (state.kind === "observation_failed") return { kind: "observation_failed", message: "受付済みの実行状況を取得できませんでした。編集内容はこの画面で保持しています。実行状況を再確認してください。" };
  if (state.kind === "acceptance_unknown") return { kind: "unknown", message: "受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。" };
  if (state.kind === "error") {
    return { kind: "error", message: gekiAccessDeniedReason(state.reason)
      ? "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。"
      : "実行結果を取得できませんでした。時間をおいてページを再読み込みしてください。" };
  }
  if (state.kind !== "ready") return { kind: "pending", message: "劇脚本の実行状況を確認しています…" };
  const run = state.run;
  if (run.featureId !== "geki") return { kind: "error", message: "劇脚本の実行結果ではありません。" };
  if (run.outcome === null && run.settlementStatus === "reconciliation_pending") {
    return { kind: "unknown", message: "生成の受付状況を確認中です。再送や再生成はできません。" };
  }
  switch (run.outcome?.kind) {
    case "empty": return { kind: "empty", message: "台本が空でした。テーマや人数を確認してください。" };
    case "refused": return { kind: "refused", message: "この入力では台本を生成できませんでした。テーマや補足を見直してください。" };
    case "failed": return { kind: "failed", message: "台本の生成に失敗しました。時間をおいて再生成してください。" };
    case "cancelled": return { kind: "cancelled", message: "台本の生成は取り消されました。" };
  }
  if (run.status === "succeeded" && run.outcome?.kind === "completed" && run.result !== null && run.result.kind !== "image") {
    const output = parseGekiOutput(run.result.content);
    if (output.kind === "draft") {
      return { kind: "draft", runId: run.runId, draft: output.draft, settlementPending: run.settlementStatus === "reconciliation_pending", message: "AIの下書きを取得しました。配役と台本を確認して編集してください。" };
    }
    return { kind: "error", message: "台本の項目を確認できませんでした。本文を推測して取り込むことはできません。" };
  }
  if (["succeeded", "failed", "cancelled"].includes(run.status)) return { kind: "error", message: "台本の結果を確認できませんでした。" };
  return { kind: "pending", message: "劇脚本を生成しています…" };
}
