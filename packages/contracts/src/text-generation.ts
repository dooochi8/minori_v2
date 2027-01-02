import { ASOBI_OUTPUT_FIELDS, type AsobiDraft } from "./asobi.js";
import { DENWA_OUTPUT_FIELDS, type DenwaDraft } from "./denwa.js";
import { ehonDraftKeepsSources, parseEhonDraft, type EhonDraft } from "./ehon.js";
import { parseGekiOutput, type GekiDraft } from "./geki.js";
import { HATTATSU_OUTPUT_FIELDS, type HattatsuDraft } from "./hattatsu.js";
import { HIYARI_OUTPUT_FIELDS, type HiyariDraft } from "./hiyari.js";
import { KOTOBA_OUTPUT_FIELDS, type KotobaDraft } from "./kotoba.js";
import type { MailReplyDraft } from "./mail-reply.js";
import { OTAYORI_BLANK_FIELDS, OTAYORI_OUTPUT_FIELDS, type OtayoriDraft } from "./otayori.js";
import type { SeisakuDraft } from "./seisaku.js";
import { isOneOf, isRecord } from "./record.js";
import { parseTextDraftJson } from "./text-json.js";
import { holdsUnknownId } from "./wire.js";
import { decodeSearchedOutput } from "./web-search.js";
import type { YourokuDraft } from "./youroku.js";

export { TEXT_CONTENT_MAX_BYTES, parseTextDraftJson } from "./text-json.js";

export const TEXT_FIELD_FEATURE_IDS = ["mail", "seisaku", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu"] as const;
export type TextFieldFeatureId = (typeof TEXT_FIELD_FEATURE_IDS)[number];
export const TEXT_FEATURE_IDS = [...TEXT_FIELD_FEATURE_IDS, "geki", "ehon"] as const;
export type TextFeatureId = (typeof TEXT_FEATURE_IDS)[number];
export const SEARCHED_TEXT_FEATURE_IDS = ["ehon"] as const satisfies readonly TextFeatureId[];
export type SearchedTextFeatureId = (typeof SEARCHED_TEXT_FEATURE_IDS)[number];
export interface TextDraftByFeature { mail: MailReplyDraft; seisaku: SeisakuDraft; youroku: YourokuDraft; kotoba: KotobaDraft; otayori: OtayoriDraft; denwa: DenwaDraft; hiyari: HiyariDraft; asobi: AsobiDraft; hattatsu: HattatsuDraft; geki: GekiDraft; ehon: EhonDraft }
export type TextDraft = TextDraftByFeature[TextFeatureId];
export const TEXT_HTTP_MAX_BYTES = 512 * 1024;
export const DRAFT_VERSIONS_MAX_BYTES = TEXT_HTTP_MAX_BYTES * 20;
export const TEXT_FIELDS = {
  mail: ["subject", "body"],
  seisaku: ["title", "materials", "preparation", "steps", "duration", "aim", "safety_notes", "how_to_play", "arrangement"],
  youroku: ["draft", "cautions", "revision_candidates"],
  kotoba: KOTOBA_OUTPUT_FIELDS,
  otayori: OTAYORI_OUTPUT_FIELDS,
  denwa: DENWA_OUTPUT_FIELDS,
  hiyari: HIYARI_OUTPUT_FIELDS,
  asobi: ASOBI_OUTPUT_FIELDS,
  hattatsu: HATTATSU_OUTPUT_FIELDS,
} as const;
type FeatureFieldLists = { readonly [F in TextFieldFeatureId]: readonly (typeof TEXT_FIELDS)[F][number][] };
type FieldLabels<F extends TextFieldFeatureId> = { readonly [Field in (typeof TEXT_FIELDS)[F][number]]: string };

export const TEXT_FIELD_LABELS: { readonly [F in TextFieldFeatureId]: FieldLabels<F> } = {
  mail: { subject: "件名", body: "本文" },
  seisaku: {
    title: "タイトル",
    materials: "材料",
    preparation: "準備",
    steps: "手順",
    duration: "時間",
    aim: "ねらい",
    safety_notes: "安全注意",
    how_to_play: "遊び方",
    arrangement: "アレンジ",
  },
  youroku: { draft: "文案", cautions: "注意点", revision_candidates: "修正候補" },
  kotoba: {
    short_phrase: "短く伝える言い方",
    accepting_phrase: "気持ちを受け止めて選んでもらう言い方",
    inviting_phrase: "楽しく誘う言い方",
    points: "声をかけるときのポイント",
  },
  otayori: { title: "題名", body: "本文", event_details: "日時・場所・持ち物のまとめ", checks: "出す前に確かめること" },
  denwa: { opening: "最初のひとこと", script: "話す順の台本", answers: "聞かれそうなことと答え方", follow_ups: "その場で約束せず持ち帰ること" },
  hiyari: {
    summary: "概要",
    course: "経緯",
    causes_environment: "考えられる原因：環境",
    causes_people: "考えられる原因：人の動き",
    causes_procedure: "考えられる原因：手順",
    prevention: "再発を防ぐ手立て",
    checks: "報告の前に確かめること",
  },
  asobi: { classic_play: "定番の遊び", arranged_play: "ひと工夫した遊び", instant_play: "準備なしですぐできる遊び", safety_notes: "安全の注意" },
  hattatsu: { backgrounds: "考えられる背景", approaches: "関わり方の案", environment: "環境の工夫", records: "記録しておくとよいこと" },
};

export const TEXT_SINGLE_LINE_INPUT_FIELDS: FeatureFieldLists = {
  mail: ["subject"],
  seisaku: ["title", "duration"],
  youroku: [],
  kotoba: [],
  otayori: ["title"],
  denwa: [],
  hiyari: [],
  asobi: [],
  hattatsu: [],
};

export const TEXT_BLANK_FIELDS: FeatureFieldLists = {
  mail: [],
  seisaku: [],
  youroku: [],
  kotoba: [],
  otayori: OTAYORI_BLANK_FIELDS,
  denwa: [],
  hiyari: [],
  asobi: [],
  hattatsu: [],
};

export const TEXT_STAFF_ONLY_FIELDS: FeatureFieldLists = {
  mail: [],
  seisaku: [],
  youroku: [],
  kotoba: [],
  otayori: ["checks"],
  denwa: [],
  hiyari: ["checks"],
  asobi: [],
  hattatsu: [],
};

export const TEXT_COPY_HEADINGS: { readonly [F in TextFeatureId]: "omitted" | "included" } = {
  mail: "omitted",
  seisaku: "omitted",
  youroku: "omitted",
  kotoba: "omitted",
  otayori: "omitted",
  denwa: "omitted",
  hiyari: "included",
  asobi: "included",
  hattatsu: "included",
  geki: "included",
  ehon: "included",
};

export function isTextFeatureId(value: unknown): value is TextFeatureId {
  return typeof value === "string" && TEXT_FEATURE_IDS.some((id) => id === value);
}

export function isTextFieldFeatureId(value: unknown): value is TextFieldFeatureId {
  return typeof value === "string" && TEXT_FIELD_FEATURE_IDS.some((id) => id === value);
}

export type TextDraftFields = Readonly<Record<string, string>>;
const TEXT_DRAFT_FIELD_MAX_CHARACTERS = 4096;
function textDraftFieldsOf(featureId: TextFieldFeatureId, value: unknown): TextDraftFields | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const fields = TEXT_FIELDS[featureId];
  if (Object.keys(value).length !== fields.length) return null;
  const parsed: Record<string, string> = {};
  for (const field of fields) {
    const fieldValue: unknown = Object.hasOwn(value, field) ? Reflect.get(value, field) : undefined;
    if (typeof fieldValue !== "string" || [...fieldValue].length > TEXT_DRAFT_FIELD_MAX_CHARACTERS) return null;
    parsed[field] = fieldValue;
  }
  return parsed;
}
function isTextFieldDraft<F extends TextFieldFeatureId>(featureId: F, value: unknown): value is TextDraftByFeature[F] {
  return textDraftFieldsOf(featureId, value) !== null;
}
function decodeTextFieldDraft<F extends TextFieldFeatureId>(featureId: F, text: string): TextDraftByFeature[F] | null {
  const value = parseTextDraftJson(text);
  return isTextFieldDraft(featureId, value) ? value : null;
}
function decodeGekiDraft(text: string): GekiDraft | null {
  const output = parseGekiOutput(text);
  return output.kind === "draft" ? output.draft : null;
}
type TextDraftDecoders = { readonly [F in TextFeatureId]: (text: string) => TextDraftByFeature[F] | null };
const TEXT_DRAFT_DECODERS: TextDraftDecoders = {
  mail: (text) => decodeTextFieldDraft("mail", text),
  seisaku: (text) => decodeTextFieldDraft("seisaku", text),
  youroku: (text) => decodeTextFieldDraft("youroku", text),
  kotoba: (text) => decodeTextFieldDraft("kotoba", text),
  otayori: (text) => decodeTextFieldDraft("otayori", text),
  denwa: (text) => decodeTextFieldDraft("denwa", text),
  hiyari: (text) => decodeTextFieldDraft("hiyari", text),
  asobi: (text) => decodeTextFieldDraft("asobi", text),
  hattatsu: (text) => decodeTextFieldDraft("hattatsu", text),
  geki: decodeGekiDraft,
  ehon: parseEhonDraft,
};
export function decodeTextDraft<F extends TextFeatureId>(featureId: F, text: string): TextDraftByFeature[F] | null {
  const decode: (text: string) => TextDraftByFeature[F] | null = TEXT_DRAFT_DECODERS[featureId];
  return decode(text);
}
export function decodeTextDraftFields(featureId: TextFieldFeatureId, text: string): TextDraftFields | null {
  return textDraftFieldsOf(featureId, parseTextDraftJson(text));
}
export function encodeTextDraft<F extends TextFeatureId>(featureId: F, draft: TextDraftByFeature[F]): string {
  const text = JSON.stringify(draft);
  if (decodeTextDraft(featureId, text) === null) throw new Error("INVALID_TEXT_DRAFT");
  return text;
}
export function savedTextDraft(featureId: string, resultContent: string): string | null {
  return isOneOf(SEARCHED_TEXT_FEATURE_IDS, featureId) ? decodeSearchedOutput(resultContent)?.output ?? null : resultContent;
}
const DRAFTS_KEEP_SOURCES: Readonly<Record<SearchedTextFeatureId, (text: string, originalText: string) => boolean>> = {
  ehon: (text, originalText) => {
    const draft = parseEhonDraft(text);
    const original = parseEhonDraft(originalText);
    return draft !== null && original !== null && ehonDraftKeepsSources(draft, original);
  },
};
export function textDraftKeepsSources(featureId: TextFeatureId, text: string, originalText: string): boolean {
  return !isOneOf(SEARCHED_TEXT_FEATURE_IDS, featureId) || DRAFTS_KEEP_SOURCES[featureId](text, originalText);
}
export interface TextDocument { readonly id: string; readonly artifact_id: string; readonly organization_id: string; readonly user_id: string; readonly feature_id: TextFeatureId; readonly revision: number; readonly text: string }
export interface TextVersion { readonly version: number; readonly text: string; readonly saved_at: string }
export type TextShareVisibility = "organization" | "administrators";
const ANY_SHARE_VISIBILITY: readonly TextShareVisibility[] = ["organization", "administrators"];
export const TEXT_SHARE_VISIBILITIES: { readonly [F in TextFeatureId]: readonly TextShareVisibility[] } = {
  mail: ANY_SHARE_VISIBILITY,
  seisaku: ANY_SHARE_VISIBILITY,
  youroku: ANY_SHARE_VISIBILITY,
  kotoba: ANY_SHARE_VISIBILITY,
  otayori: ANY_SHARE_VISIBILITY,
  denwa: ANY_SHARE_VISIBILITY,
  hiyari: ANY_SHARE_VISIBILITY,
  asobi: ANY_SHARE_VISIBILITY,
  hattatsu: ["administrators"],
  geki: ANY_SHARE_VISIBILITY,
  ehon: ANY_SHARE_VISIBILITY,
};
export type TextShareStatus = "active" | "revoked" | "deleted";
export type TextShareAuthorKind = "active" | "left" | "deleted";
export interface TextShareAuthor { readonly kind: TextShareAuthorKind; readonly name: string | null }
export interface TextShare {
  readonly id: string;
  readonly organization_id: string;
  readonly feature_id: TextFeatureId;
  readonly visibility: TextShareVisibility;
  readonly status: TextShareStatus;
  readonly content: string | null;
  readonly file_ids: readonly string[];
  readonly author_display: TextShareAuthor;
  readonly viewer_is_author: boolean;
  readonly created_at: string;
  readonly retention_expires_at: string;
}
export type ActiveTextShare = TextShare & { readonly status: "active"; readonly content: string };

const TEXT_SHARE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;
export function isShareIdentifier(value: unknown): value is string {
  return typeof value === "string" && TEXT_SHARE_IDENTIFIER.test(value);
}
function isTextShareVisibility(value: unknown): value is TextShareVisibility {
  return value === "organization" || value === "administrators";
}
function isTextShareStatus(value: unknown): value is TextShareStatus {
  return value === "active" || value === "revoked" || value === "deleted";
}
function isTextShareAuthorKind(value: unknown): value is TextShareAuthor["kind"] {
  return value === "active" || value === "left" || value === "deleted";
}
function decodeTextShareAuthor(value: unknown): TextShareAuthor | null {
  if (typeof value !== "object" || value === null || !("kind" in value) || !("name" in value)) return null;
  const { kind, name } = value;
  if (!isTextShareAuthorKind(kind) || (name !== null && typeof name !== "string")) return null;
  return { kind, name };
}
function decodeTextShareContent(featureId: TextFeatureId, status: TextShareStatus, value: unknown): string | null | undefined {
  if (status !== "active") return value === null ? null : undefined;
  return typeof value === "string" && decodeTextDraft(featureId, value) !== null ? value : undefined;
}

export function hasUnknownTextShareId(row: unknown): boolean {
  if (holdsUnknownId(row, { feature_id: isTextFeatureId, visibility: isTextShareVisibility, status: isTextShareStatus })) return true;
  return isRecord(row) && holdsUnknownId(row.author_display, { kind: isTextShareAuthorKind });
}

export function decodeTextShare(value: unknown): TextShare | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record: Record<string, unknown> = { ...value };
  const { id, organization_id: organizationId, feature_id: featureId, visibility, status, file_ids: fileIds,
    viewer_is_author: viewerIsAuthor, created_at: createdAt, retention_expires_at: retentionExpiresAt } = record;
  if (!isShareIdentifier(id) || !isShareIdentifier(organizationId) || !isTextFeatureId(featureId) || !isTextShareVisibility(visibility) ||
    !isTextShareStatus(status) || !Array.isArray(fileIds) || fileIds.length !== 0 || typeof viewerIsAuthor !== "boolean" ||
    typeof createdAt !== "string" || typeof retentionExpiresAt !== "string") return null;
  const author = decodeTextShareAuthor(record.author_display);
  const content = decodeTextShareContent(featureId, status, record.content);
  if (author === null || content === undefined || (viewerIsAuthor && (status !== "active" || author.kind !== "active"))) return null;
  return { id, organization_id: organizationId, feature_id: featureId, visibility, status, content, file_ids: [],
    author_display: author, viewer_is_author: viewerIsAuthor, created_at: createdAt, retention_expires_at: retentionExpiresAt };
}

export function isActiveTextShare(share: TextShare): share is ActiveTextShare {
  return share.status === "active" && share.content !== null;
}
