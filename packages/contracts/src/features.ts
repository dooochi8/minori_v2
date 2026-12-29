export const CORE6_FEATURES = [
  { id: "mail", name: "メール返信", available: false, ui_type: "form" },
  { id: "seisaku", name: "製作レシピ", available: false, ui_type: "form" },
  { id: "nurie", name: "ぬりえ", available: false, ui_type: "form" },
  { id: "illust", name: "イラスト", available: false, ui_type: "form" },
  { id: "unlimited", name: "minori AI", available: false, ui_type: "chat" },
  { id: "youroku", name: "指導要録", available: false, ui_type: "form" },
  { id: "geki", name: "劇脚本メーカー", available: false, ui_type: "form" },
  { id: "otayori", name: "お便り", available: false, ui_type: "form" },
  { id: "denwa", name: "保護者電話対応", available: false, ui_type: "form" },
  { id: "hiyari", name: "ヒヤリハット報告", available: false, ui_type: "form" },
  { id: "asobi", name: "保育あそび提案", available: false, ui_type: "form" },
  { id: "hattatsu", name: "発達特性サポート", available: false, ui_type: "form" },
  { id: "ehon", name: "絵本ソムリエ", available: false, ui_type: "form" },
  { id: "kotoba", name: "モンテ流言葉変換", available: false, ui_type: "form" },
] as const satisfies readonly {
  readonly id: string;
  readonly name: string;
  readonly available: boolean;
  readonly ui_type: "form" | "chat";
}[];

export type Core6Feature = (typeof CORE6_FEATURES)[number];
export type Core6FeatureId = Core6Feature["id"];

export type AiRunFeatureId = Extract<Core6Feature, { readonly ui_type: "form" }>["id"];

export function isAiRunFeatureId(value: unknown): value is AiRunFeatureId {
  return CORE6_FEATURES.some((feature) => feature.ui_type === "form" && feature.id === value);
}
