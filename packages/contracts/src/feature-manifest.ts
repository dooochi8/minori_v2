import { CORE6_FEATURES, type Core6FeatureId } from "./features.js";

export const CORE6_FEATURE_IDS = CORE6_FEATURES.map((feature) => feature.id);

const CORE6_IDS: ReadonlySet<string> = new Set(CORE6_FEATURE_IDS);

export function isCore6FeatureId(value: unknown): value is Core6FeatureId {
  return typeof value === "string" && CORE6_IDS.has(value);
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
