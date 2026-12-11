import {
  gekiCastingIssues,
  GEKI_OUTPUT_FIELDS,
  GEKI_STAGING_FIELDS,
  parseGekiHeadcount,
  type GekiCastingIssue,
  type GekiDraft,
  type GekiOutputField,
  type GekiStagingField,
  type GekiStagingNotes,
} from "@minori/contracts";

export interface GekiCastRow {
  readonly id: string;
  readonly role: string;
  readonly count: string;
  readonly description: string;
}

export interface GekiLineRow {
  readonly id: string;
  readonly role: string;
  readonly text: string;
}

export interface GekiSceneRow {
  readonly id: string;
  readonly narration: string;
  readonly lines: readonly GekiLineRow[];
}

export interface GekiScript {
  readonly title: string;
  readonly synopsis: string;
  readonly cast: readonly GekiCastRow[];
  readonly scenes: readonly GekiSceneRow[];
  readonly staging_notes: GekiStagingNotes;
}

export interface GekiEditor {
  readonly runId: string;
  readonly script: GekiScript;
  readonly edited: boolean;
  readonly nextRowId: number;
}

type GekiCastField = "role" | "count" | "description";
type GekiLineField = "role" | "text";

export type GekiEdit =
  | { readonly type: "title" | "synopsis"; readonly value: string }
  | { readonly type: "cast"; readonly index: number; readonly field: GekiCastField; readonly value: string }
  | { readonly type: "add_cast" }
  | { readonly type: "remove_cast"; readonly index: number }
  | { readonly type: "narration"; readonly scene: number; readonly value: string }
  | { readonly type: "line"; readonly scene: number; readonly line: number; readonly field: GekiLineField; readonly value: string }
  | { readonly type: "add_line"; readonly scene: number }
  | { readonly type: "remove_line"; readonly scene: number; readonly line: number }
  | { readonly type: "add_scene" }
  | { readonly type: "remove_scene"; readonly scene: number }
  | { readonly type: "staging"; readonly field: GekiStagingField; readonly value: string };

export const GEKI_SECTION_LABELS: Readonly<Record<GekiOutputField, string>> = {
  title: "題名",
  synopsis: "あらすじ",
  cast: "配役一覧",
  scenes: "台本",
  staging_notes: "演出・準備のメモ",
};

export const GEKI_STAGING_LABELS: Readonly<Record<GekiStagingField, string>> = {
  props: "小道具",
  costumes: "衣装",
  songs: "歌",
  movement: "動き",
};

export function gekiScriptFromDraft(draft: GekiDraft): { readonly script: GekiScript; readonly nextRowId: number } {
  let nextRowId = 0;
  const id = () => `row-${nextRowId++}`;
  const script: GekiScript = {
    title: draft.title,
    synopsis: draft.synopsis,
    cast: draft.cast.map((entry) => ({ id: id(), role: entry.role, count: String(entry.count), description: entry.description })),
    scenes: draft.scenes.map((scene) => ({ id: id(), narration: scene.narration, lines: scene.lines.map((line) => ({ id: id(), role: line.role, text: line.text })) })),
    staging_notes: { ...draft.staging_notes },
  };
  return { script, nextRowId };
}

export function gekiEditorFromDraft(runId: string, draft: GekiDraft): GekiEditor {
  const { script, nextRowId } = gekiScriptFromDraft(draft);
  return { runId, script, edited: false, nextRowId };
}

function replaceAt<T>(items: readonly T[], index: number, update: (item: T) => T): readonly T[] {
  return items.map((item, position) => (position === index ? update(item) : item));
}

function removeAt<T>(items: readonly T[], index: number): readonly T[] {
  return items.filter((_, position) => position !== index);
}

function editScript(script: GekiScript, edit: GekiEdit, rowId: string): GekiScript {
  switch (edit.type) {
    case "title":
    case "synopsis":
      return { ...script, [edit.type]: edit.value };
    case "cast":
      return { ...script, cast: replaceAt(script.cast, edit.index, (row) => ({ ...row, [edit.field]: edit.value })) };
    case "add_cast":
      return { ...script, cast: [...script.cast, { id: rowId, role: "", count: "1", description: "" }] };
    case "remove_cast":
      return script.cast.length <= 1 ? script : { ...script, cast: removeAt(script.cast, edit.index) };
    case "narration":
      return { ...script, scenes: replaceAt(script.scenes, edit.scene, (scene) => ({ ...scene, narration: edit.value })) };
    case "line":
      return { ...script, scenes: replaceAt(script.scenes, edit.scene, (scene) => ({ ...scene, lines: replaceAt(scene.lines, edit.line, (line) => ({ ...line, [edit.field]: edit.value })) })) };
    case "add_line":
      return { ...script, scenes: replaceAt(script.scenes, edit.scene, (scene) => ({ ...scene, lines: [...scene.lines, { id: rowId, role: "", text: "" }] })) };
    case "remove_line":
      return (script.scenes[edit.scene]?.lines.length ?? 0) <= 1 ? script
        : { ...script, scenes: replaceAt(script.scenes, edit.scene, (scene) => ({ ...scene, lines: removeAt(scene.lines, edit.line) })) };
    case "add_scene":
      return { ...script, scenes: [...script.scenes, { id: rowId, narration: "", lines: [{ id: `${rowId}-line`, role: "", text: "" }] }] };
    case "remove_scene":
      return script.scenes.length <= 1 ? script : { ...script, scenes: removeAt(script.scenes, edit.scene) };
    case "staging":
      return { ...script, staging_notes: { ...script.staging_notes, [edit.field]: edit.value } };
  }
}

export function editGeki(editor: GekiEditor, edit: GekiEdit): GekiEditor {
  const script = editScript(editor.script, edit, `row-${editor.nextRowId}`);
  return script === editor.script ? editor : { ...editor, script, edited: true, nextRowId: editor.nextRowId + 1 };
}

const CASTING_NOTICES: Readonly<Record<GekiCastingIssue, (total: number, childrenCount: number) => string>> = {
  cast_total_mismatch: (total, childrenCount) => `配役の人数の合計（${total}人）が、子どもの人数（${childrenCount}人）と合っていません。`,
  duplicate_role: () => "同じ役名が配役一覧に2つ以上あります。",
  unknown_speaker: () => "台本に、配役一覧にない役名のセリフがあります。",
  silent_role: () => "セリフのない役があります。全員に出番があるか確認してください。",
};

export function gekiScriptNotices(script: GekiScript, childrenCount: number | null): readonly string[] {
  const counts = script.cast.map((row) => parseGekiHeadcount(row.count));
  const named = script.cast.flatMap((row, index) => (row.role.trim().length === 0 ? [] : [{ role: row.role.trim(), count: counts[index] ?? 0, description: row.description }]));
  const scenes = script.scenes.map((scene) => ({ narration: scene.narration, lines: scene.lines.flatMap((line) => (line.role.trim().length === 0 ? [] : [{ role: line.role.trim(), text: line.text }])) }));
  const notices: string[] = [];
  const countsValid = counts.every((count) => count !== null);
  if (!countsValid) notices.push("配役の人数は1〜40の整数で入力してください。");
  if (script.cast.some((row) => row.role.trim().length === 0) || script.scenes.some((scene) => scene.lines.some((line) => line.role.trim().length === 0))) {
    notices.push("役名が空の配役かセリフがあります。");
  }
  const total = named.reduce((sum, row) => sum + row.count, 0);
  const issues = gekiCastingIssues({ title: script.title, synopsis: script.synopsis, cast: named, scenes, staging_notes: script.staging_notes }, { childrenCount: childrenCount ?? total });
  for (const issue of issues) {
    if (issue === "cast_total_mismatch" && (!countsValid || childrenCount === null)) continue;
    notices.push(CASTING_NOTICES[issue](total, childrenCount ?? total));
  }
  return notices;
}

function castText(script: GekiScript): string {
  return script.cast.map(({ role: castName, count, description }) => `${castName}（${count}人）：${description}`).join("\n");
}

function scenesText(script: GekiScript): string {
  return script.scenes.map((scene, index) => [
    `【場面${index + 1}】`,
    ...(scene.narration.trim().length === 0 ? [] : [`ナレーション：${scene.narration}`]),
    ...scene.lines.map(({ role: speaker, text }) => `${speaker}「${text}」`),
  ].join("\n")).join("\n\n");
}

function stagingText(script: GekiScript): string {
  return GEKI_STAGING_FIELDS.map((field) => `${GEKI_STAGING_LABELS[field]}：${script.staging_notes[field]}`).join("\n");
}

export function gekiSectionText(script: GekiScript, section: GekiOutputField): string {
  switch (section) {
    case "title": return script.title;
    case "synopsis": return script.synopsis;
    case "cast": return castText(script);
    case "scenes": return scenesText(script);
    case "staging_notes": return stagingText(script);
  }
}

export function gekiScriptText(script: GekiScript): string {
  return GEKI_OUTPUT_FIELDS.map((section) => `■${GEKI_SECTION_LABELS[section]}\n${gekiSectionText(script, section)}`).join("\n\n");
}
