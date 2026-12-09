export const CORE6_FEATURES = [
  { id: "mail", name: "メール返信", available: false, ui_type: "form" },
  { id: "seisaku", name: "製作レシピ", available: false, ui_type: "form" },
  { id: "nurie", name: "ぬりえ", available: false, ui_type: "form" },
  { id: "illust", name: "イラスト", available: false, ui_type: "form" },
  { id: "unlimited", name: "minori AI", available: false, ui_type: "chat" },
  { id: "youroku", name: "指導要録", available: false, ui_type: "form" },
  { id: "geki", name: "劇脚本メーカー", available: false, ui_type: "form" },
] as const satisfies readonly {
  readonly id: string;
  readonly name: string;
  readonly available: boolean;
  readonly ui_type: "form" | "chat";
}[];

export type Core6Feature = (typeof CORE6_FEATURES)[number];
export type Core6FeatureId = Core6Feature["id"];
