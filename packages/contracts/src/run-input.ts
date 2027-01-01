import type { AsobiInputWire } from "./asobi.js";
import type { DenwaInputWire } from "./denwa.js";
import type { EhonInputWire } from "./ehon.js";
import type { GekiInputWire } from "./geki.js";
import type { HattatsuInputWire } from "./hattatsu.js";
import type { HiyariInputWire } from "./hiyari.js";
import type { IllustInputWire } from "./illust.js";
import type { KotobaInputWire } from "./kotoba.js";
import type { MailInputWire } from "./mail-reply.js";
import type { NurieInputWire } from "./nurie.js";
import type { OtayoriInputWire } from "./otayori.js";
import type { SeisakuInputWire } from "./seisaku.js";
import type { TextResultSection } from "./text-run.js";
import type { YourokuInputWire } from "./youroku.js";

export const RUN_INPUT_SUMMARY_MAX_LENGTH = 80;

export const AI_RUN_REQUEST_MAX_BYTES = 128 * 1_024;

export type RunInputRecord = Readonly<Record<string, unknown>>;

export type RunInputView =
  | { readonly kind: "sections"; readonly sections: readonly TextResultSection[] }
  | { readonly kind: "missing" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "unreadable" };

interface RunInputField<Field extends string> {
  readonly field: Field;
  readonly label: string;
  readonly unit?: string;
}

interface RunInputLayout<Field extends string> {
  readonly fields: readonly RunInputField<Field>[];
  readonly summary: readonly Field[];
}

const TYPED_RUN_INPUT_LAYOUTS = {
  mail: {
    fields: [
      { field: "original_email", label: "受信したメール" },
      { field: "reply_points", label: "返信で伝える要点" },
      { field: "tone", label: "文体・トーン" },
      { field: "language", label: "言語" },
    ],
    summary: ["reply_points"],
  },
  seisaku: {
    fields: [
      { field: "source_materials", label: "素材" },
      { field: "target_age", label: "対象年齢" },
      { field: "season", label: "季節" },
    ],
    summary: ["source_materials", "target_age", "season"],
  },
  nurie: {
    fields: [
      { field: "theme", label: "テーマ" },
      { field: "target_age", label: "対象年齢" },
    ],
    summary: ["theme", "target_age"],
  },
  illust: {
    fields: [
      { field: "content", label: "内容" },
      { field: "style", label: "画風" },
    ],
    summary: ["content", "style"],
  },
  youroku: {
    fields: [
      { field: "grade", label: "学年" },
      { field: "episode", label: "今年のエピソード" },
      { field: "prior_record", label: "前年度記録" },
    ],
    summary: ["grade", "episode"],
  },
  geki: {
    fields: [
      { field: "grade", label: "学年" },
      { field: "children_count", label: "子どもの人数", unit: "人" },
      { field: "script_length", label: "台本の長さ" },
      { field: "theme", label: "物語のテーマ" },
      { field: "cast_request", label: "配役の希望" },
      { field: "notes", label: "補足" },
    ],
    summary: ["theme", "grade", "children_count"],
  },
  kotoba: {
    fields: [
      { field: "situation", label: "言いたくなった言葉や困っている状況" },
      { field: "age", label: "年齢" },
    ],
    summary: ["situation", "age"],
  },
  otayori: {
    fields: [
      { field: "letter_type", label: "種類" },
      { field: "message", label: "伝えたいこと" },
      { field: "audience", label: "宛先" },
      { field: "season", label: "月や季節" },
      { field: "date_time", label: "日時" },
      { field: "place", label: "場所" },
      { field: "belongings", label: "持ち物" },
    ],
    summary: ["message", "letter_type"],
  },
  denwa: {
    fields: [
      { field: "purpose", label: "電話の用件" },
      { field: "facts", label: "伝える事実" },
      { field: "parent_state", label: "保護者の様子" },
      { field: "avoid", label: "避けたいこと" },
    ],
    summary: ["purpose"],
  },
  hiyari: {
    fields: [
      { field: "occurred_at", label: "起きた日時" },
      { field: "place", label: "起きた場所" },
      { field: "situation", label: "何が起きそうだったか、そのときの状況" },
      { field: "injury", label: "けがの有無" },
      { field: "children", label: "子どもの年齢と人数" },
      { field: "response", label: "その場でしたこと" },
    ],
    summary: ["occurred_at", "place"],
  },
  asobi: {
    fields: [
      { field: "age", label: "年齢" },
      { field: "place", label: "場所" },
      { field: "group_size", label: "人数" },
      { field: "tools", label: "使える道具" },
      { field: "aim", label: "ねらいや今の様子" },
    ],
    summary: ["age", "place", "group_size"],
  },
  hattatsu: {
    fields: [
      { field: "age", label: "年齢" },
      { field: "scene", label: "困っている場面" },
      { field: "usual", label: "ふだんの様子" },
      { field: "tried", label: "これまでに試したこと" },
    ],
    summary: ["scene", "age"],
  },
  ehon: {
    fields: [
      { field: "looking_for", label: "どんな絵本を探しているか" },
      { field: "age", label: "年齢" },
      { field: "scene", label: "使う場面" },
    ],
    summary: ["looking_for", "age"],
  },
} satisfies {
  readonly mail: RunInputLayout<keyof MailInputWire>;
  readonly seisaku: RunInputLayout<keyof SeisakuInputWire>;
  readonly nurie: RunInputLayout<keyof NurieInputWire>;
  readonly illust: RunInputLayout<keyof IllustInputWire>;
  readonly youroku: RunInputLayout<keyof YourokuInputWire>;
  readonly geki: RunInputLayout<keyof GekiInputWire>;
  readonly kotoba: RunInputLayout<keyof KotobaInputWire>;
  readonly otayori: RunInputLayout<keyof OtayoriInputWire>;
  readonly denwa: RunInputLayout<keyof DenwaInputWire>;
  readonly hiyari: RunInputLayout<keyof HiyariInputWire>;
  readonly asobi: RunInputLayout<keyof AsobiInputWire>;
  readonly hattatsu: RunInputLayout<keyof HattatsuInputWire>;
  readonly ehon: RunInputLayout<keyof EhonInputWire>;
};

const RUN_INPUT_LAYOUTS: ReadonlyMap<string, RunInputLayout<string>> = new Map(Object.entries(TYPED_RUN_INPUT_LAYOUTS));

function fieldText(value: unknown, unit: string): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? `${value}${unit}` : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length === 0 ? null : `${text}${unit}`;
}

export function parseRunInputRecord(value: unknown): RunInputRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : null;
}

function layoutSections(layout: RunInputLayout<string>, input: RunInputRecord): readonly TextResultSection[] {
  const values = new Map(Object.entries(input));
  return layout.fields.flatMap(({ field, label, unit = "" }) => {
    const value = fieldText(values.get(field), unit);
    return value === null ? [] : [{ field, label, value }];
  });
}

export function runInputSections(featureId: string, input: unknown): readonly TextResultSection[] {
  const layout = RUN_INPUT_LAYOUTS.get(featureId);
  const record = parseRunInputRecord(input);
  return layout === undefined || record === null ? [] : layoutSections(layout, record);
}

export function runInputView(featureId: string, input: RunInputRecord | null): RunInputView {
  if (input === null) return { kind: "missing" };
  const layout = RUN_INPUT_LAYOUTS.get(featureId);
  if (layout === undefined) return { kind: "unsupported" };
  const sections = layoutSections(layout, input);
  return sections.length === 0 ? { kind: "unreadable" } : { kind: "sections", sections };
}

const GRAPHEMES = new Intl.Segmenter("ja", { granularity: "grapheme" });

function truncateSummary(text: string): string {
  if ([...text].length <= RUN_INPUT_SUMMARY_MAX_LENGTH) return text;
  let kept = "";
  let length = 0;
  for (const { segment } of GRAPHEMES.segment(text)) {
    length += [...segment].length;
    if (length > RUN_INPUT_SUMMARY_MAX_LENGTH - 1) break;
    kept += segment;
  }
  return `${kept}…`;
}

export function runInputSummary(featureId: string, input: unknown): string | null {
  const sections = runInputSections(featureId, input);
  const parts = (RUN_INPUT_LAYOUTS.get(featureId)?.summary ?? []).flatMap((field) => {
    const section = sections.find((candidate) => candidate.field === field);
    return section === undefined ? [] : [section.value.replace(/\s+/gu, " ")];
  });
  return parts.length === 0 ? null : truncateSummary(parts.join(" / "));
}

export function isRunInputSummary(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && [...value].length <= RUN_INPUT_SUMMARY_MAX_LENGTH;
}
