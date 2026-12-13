export const RUN_INPUT_SUMMARY_MAX_LENGTH = 80;

export interface RunInputSection {
  readonly field: string;
  readonly label: string;
  readonly value: string;
}

interface RunInputField {
  readonly field: string;
  readonly label: string;
  readonly unit?: string;
}

interface RunInputLayout {
  readonly fields: readonly RunInputField[];
  readonly summary: readonly string[];
}

const RUN_INPUT_LAYOUTS: ReadonlyMap<string, RunInputLayout> = new Map([
  ["mail", {
    fields: [
      { field: "original_email", label: "受信したメール" },
      { field: "reply_points", label: "返信で伝える要点" },
      { field: "tone", label: "文体・トーン" },
      { field: "language", label: "言語" },
    ],
    summary: ["reply_points"],
  }],
  ["seisaku", {
    fields: [
      { field: "source_materials", label: "素材" },
      { field: "target_age", label: "対象年齢" },
      { field: "season", label: "季節" },
    ],
    summary: ["source_materials", "target_age", "season"],
  }],
  ["nurie", {
    fields: [
      { field: "theme", label: "テーマ" },
      { field: "target_age", label: "対象年齢" },
    ],
    summary: ["theme", "target_age"],
  }],
  ["illust", {
    fields: [
      { field: "content", label: "内容" },
      { field: "style", label: "画風" },
    ],
    summary: ["content", "style"],
  }],
  ["youroku", {
    fields: [
      { field: "grade", label: "学年" },
      { field: "episode", label: "今年のエピソード" },
      { field: "prior_record", label: "前年度記録" },
    ],
    summary: ["grade", "episode"],
  }],
  ["geki", {
    fields: [
      { field: "grade", label: "学年" },
      { field: "children_count", label: "子どもの人数", unit: "人" },
      { field: "script_length", label: "台本の長さ" },
      { field: "theme", label: "物語のテーマ" },
      { field: "cast_request", label: "配役の希望" },
      { field: "notes", label: "補足" },
    ],
    summary: ["theme", "grade", "children_count"],
  }],
]);

function fieldText(value: unknown, unit: string): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? `${value}${unit}` : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length === 0 ? null : `${text}${unit}`;
}

export function runInputSections(featureId: string, input: unknown): readonly RunInputSection[] {
  const layout = RUN_INPUT_LAYOUTS.get(featureId);
  if (layout === undefined || typeof input !== "object" || input === null || Array.isArray(input)) return [];
  const values = new Map(Object.entries(input));
  return layout.fields.flatMap(({ field, label, unit = "" }) => {
    const value = fieldText(values.get(field), unit);
    return value === null ? [] : [{ field, label, value }];
  });
}

export function runInputSummary(featureId: string, input: unknown): string | null {
  const sections = runInputSections(featureId, input);
  const parts = (RUN_INPUT_LAYOUTS.get(featureId)?.summary ?? []).flatMap((field) => {
    const section = sections.find((candidate) => candidate.field === field);
    return section === undefined ? [] : [section.value.replace(/\s+/gu, " ")];
  });
  if (parts.length === 0) return null;
  const characters = [...parts.join(" / ")];
  return characters.length <= RUN_INPUT_SUMMARY_MAX_LENGTH
    ? characters.join("")
    : `${characters.slice(0, RUN_INPUT_SUMMARY_MAX_LENGTH - 1).join("")}…`;
}

export function isRunInputSummary(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && [...value].length <= RUN_INPUT_SUMMARY_MAX_LENGTH;
}
