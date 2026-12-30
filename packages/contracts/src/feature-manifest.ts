import { CORE6_FEATURES, type Core6FeatureId } from "./features.js";

export const CORE6_FEATURE_IDS = CORE6_FEATURES.map((feature) => feature.id);

const CORE6_IDS: ReadonlySet<string> = new Set(CORE6_FEATURE_IDS);

export function isCore6FeatureId(value: unknown): value is Core6FeatureId {
  return typeof value === "string" && CORE6_IDS.has(value);
}

export function readKnownFeatureIds<T extends string>(value: unknown, isKnown: (entry: unknown) => entry is T): readonly T[] | null {
  if (!Array.isArray(value)) return null;
  const entries: readonly unknown[] = value;
  if (!entries.every((entry) => typeof entry === "string") || new Set(entries).size !== entries.length) return null;
  return entries.filter(isKnown);
}

export const PROVIDER_FAMILIES = ["gemini", "claude"] as const;

export type ProviderFamily = (typeof PROVIDER_FAMILIES)[number];

export type FeatureUiType = "form" | "chat";

export const CORE6_IMAGE_OUTPUT = {
  mimeType: "image/png",
  imageCount: 1,
  aspectRatio: "1:1",
  imageSize: "1K",
  width: 1024,
  height: 1024,
} as const;

export interface ManifestSchema {
  readonly document: "pending";
  readonly fields: readonly string[];
}

export type ProviderPolicy =
  | { readonly status: "pending" }
  | { readonly status: "selected"; readonly provider: ProviderFamily };

export interface FeatureManifest {
  readonly featureId: Core6FeatureId;
  readonly name: string;
  readonly route: `/ai/${Core6FeatureId}`;
  readonly uiType: FeatureUiType;
  readonly inputSchema: ManifestSchema;
  readonly outputSchema: ManifestSchema;
  readonly providerPolicy: ProviderPolicy;
  readonly imageOutput?: typeof CORE6_IMAGE_OUTPUT;
  readonly runnable: boolean;
}

export interface PublicFeature {
  readonly id: Core6FeatureId;
  readonly name: string;
  readonly available: boolean;
  readonly ui_type: FeatureUiType;
}

export interface FeatureAccess {
  readonly registered: boolean;
  readonly runnable: boolean;
  readonly allowed: boolean;
}

const pendingPolicy = { status: "pending" } as const;

function schema(fields: readonly string[]): ManifestSchema {
  return { document: "pending", fields };
}

export const CORE6_MANIFEST: readonly FeatureManifest[] = [
  {
    featureId: "mail",
    name: "メール返信",
    route: "/ai/mail",
    uiType: "form",
    inputSchema: schema(["原メール", "返信要点", "トーン", "言語"]),
    outputSchema: schema(["subject", "body"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "seisaku",
    name: "製作レシピ",
    route: "/ai/seisaku",
    uiType: "form",
    inputSchema: schema(["素材", "対象年齢", "季節"]),
    outputSchema: schema(["タイトル", "材料", "準備", "手順", "時間", "ねらい", "安全注意", "遊び方", "アレンジ"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "nurie",
    name: "ぬりえ",
    route: "/ai/nurie",
    uiType: "form",
    inputSchema: schema(["テーマ", "対象年齢"]),
    outputSchema: schema(["R2画像Artifact1件"]),
    imageOutput: CORE6_IMAGE_OUTPUT,
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "illust",
    name: "イラスト",
    route: "/ai/illust",
    uiType: "form",
    inputSchema: schema(["内容", "画風"]),
    outputSchema: schema(["R2画像Artifact1件"]),
    imageOutput: CORE6_IMAGE_OUTPUT,
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "unlimited",
    name: "minori AI",
    route: "/ai/unlimited",
    uiType: "chat",
    inputSchema: schema(["テキスト", "画像", "検索モード"]),
    outputSchema: schema(["テキスト", "必要時Citation"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "youroku",
    name: "指導要録",
    route: "/ai/youroku",
    uiType: "form",
    inputSchema: schema(["学年", "今年のエピソード", "任意の前年度記録"]),
    outputSchema: schema(["文案", "校正結果"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "geki",
    name: "劇脚本メーカー",
    route: "/ai/geki",
    uiType: "form",
    inputSchema: schema(["学年", "物語のテーマ", "子どもの人数", "台本の長さ", "任意の配役の希望", "任意の補足"]),
    outputSchema: schema(["題名", "あらすじ", "配役一覧", "台本", "演出・準備のメモ"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "otayori",
    name: "お便り",
    route: "/ai/otayori",
    uiType: "form",
    inputSchema: schema(["種類", "伝えたいこと", "任意の宛先", "任意の月や季節", "任意の日時・場所・持ち物"]),
    outputSchema: schema(["題名", "本文", "日時・場所・持ち物のまとめ", "出す前に確かめること"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "denwa",
    name: "保護者電話対応",
    route: "/ai/denwa",
    uiType: "form",
    inputSchema: schema(["電話の用件", "伝える事実", "任意の保護者の様子", "任意の避けたいこと"]),
    outputSchema: schema(["最初のひとこと", "話す順の台本", "聞かれそうなことと答え方", "その場で約束せず持ち帰ること"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "hiyari",
    name: "ヒヤリハット報告",
    route: "/ai/hiyari",
    uiType: "form",
    inputSchema: schema(["いつ", "どこで", "何が起きそうだったか・その時の状況", "けがの有無", "任意の子どもの年齢と人数", "任意のその場でしたこと"]),
    outputSchema: schema(["概要", "経緯", "考えられる原因", "再発を防ぐ手立て", "報告の前に確かめること"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "asobi",
    name: "保育あそび提案",
    route: "/ai/asobi",
    uiType: "form",
    inputSchema: schema(["年齢", "場所", "人数", "任意の使える道具", "任意のねらいや今の様子"]),
    outputSchema: schema(["定番の遊び", "ひと工夫した遊び", "準備なしですぐできる遊び", "安全の注意"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "hattatsu",
    name: "発達特性サポート",
    route: "/ai/hattatsu",
    uiType: "form",
    inputSchema: schema(["年齢", "困っている場面", "任意のふだんの様子", "任意のこれまでに試したこと"]),
    outputSchema: schema(["考えられる背景", "関わり方の案", "環境の工夫", "記録しておくとよいこと", "相談先の案内"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "ehon",
    name: "絵本ソムリエ",
    route: "/ai/ehon",
    uiType: "form",
    inputSchema: schema(["どんな絵本を探しているか", "任意の年齢", "任意の使う場面"]),
    outputSchema: schema(["絵本3冊までの書名・作者・出版社・選んだ理由・読み聞かせのコツ・確かめたページへのリンク"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
  {
    featureId: "kotoba",
    name: "モンテ流言葉変換",
    route: "/ai/kotoba",
    uiType: "form",
    inputSchema: schema(["言いたくなった言葉または困っている状況", "任意の年齢"]),
    outputSchema: schema(["短く伝える言い方", "気持ちを受け止めて選んでもらう言い方", "楽しく誘う言い方", "声をかけるときのポイント"]),
    providerPolicy: pendingPolicy,
    runnable: false,
  },
];

export function publicFeatures(
  manifest: readonly FeatureManifest[] = CORE6_MANIFEST,
): readonly PublicFeature[] {
  return manifest.map((entry) => ({
    id: entry.featureId,
    name: entry.name,
    available: entry.runnable,
    ui_type: entry.uiType,
  }));
}

export function featureAccess(
  featureId: string,
  manifest: readonly FeatureManifest[] = CORE6_MANIFEST,
): FeatureAccess {
  const entry = manifest.find((item) => item.featureId === featureId);
  const runnable = entry?.runnable === true;
  return {
    registered: entry !== undefined,
    runnable,
    allowed: entry !== undefined && runnable,
  };
}

export function publishFeatures(
  featureIds: readonly Core6FeatureId[],
  manifest: readonly FeatureManifest[] = CORE6_MANIFEST,
): readonly FeatureManifest[] {
  const selected = new Set<string>(featureIds);
  return manifest.map((entry) =>
    selected.has(entry.featureId) ? { ...entry, runnable: true } : entry,
  );
}
