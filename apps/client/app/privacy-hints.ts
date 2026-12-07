export type PrivacyHintKind = "name" | "phone" | "email" | "postal" | "address";

export interface PrivacyHint {
  readonly kind: PrivacyHintKind;
  readonly label: string;
  readonly masked: readonly string[];
}

interface Detector {
  readonly kind: PrivacyHintKind;
  readonly label: string;
  readonly find: (text: string) => readonly string[];
}

const MASK = "●";
const MASKED_EXCERPT_LIMIT = 3;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gu;
const PHONE = /(?<![\d+-])(?:\+81[-\s]?|\(?0)\d{0,10}(?:[-()]{1,2}\d{1,10}){0,3}(?![\d-])/gu;
const POSTAL = /(?:〒|郵便番号[:\s]*)\s*\d{3}-?\d{4}(?![\d-])|(?<![\d-])\d{3}-\d{4}(?![\d-]|[円人名個枚歳才年月日時分%])/gu;
const ADDRESS = /(?:[\p{Script=Han}ァ-ヶー]{0,12}?[都道府県市区町村郡])?[\p{Script=Han}ァ-ヶー]{0,8}?\d+\s*(?:丁目|番地|番(?=\s*\d+\s*号))(?:\s*\d+\s*(?:番地|番|号|-))*(?:\s*\d+)?|[\p{Script=Han}ァ-ヶー]{0,12}?[市区町村郡][\p{Script=Han}ァ-ヶー]{0,8}?\d+(?:-\d+){1,2}(?![\d-]|[円人名個枚歳才年月日時分%])/gu;
const HONORIFIC_NAME = /(?:[\p{Script=Han}]{1,6}|[ァ-ヶー]{1,8}|[ぁ-ゖ]{1,8})(?:ちゃん|くん|君|さん|さま|様)(?![\p{Script=Han}])/gu;
const PARTICLE_AFTER_NAME = /^[はがをにへとのもやよねっ]$/u;
const HONORIFIC = /(?:ちゃん|くん|君|さん|さま|様)$/u;

const COMMON_NOUN_BASES = new Set([
  "母", "父", "皆", "子", "親御", "保護者", "客", "赤", "奥", "姉", "兄", "祖父", "祖母",
  "園長", "担任", "先生", "皆々", "各位", "神", "仏", "王", "坊", "嬢", "隣", "大家", "相手", "先方",
  "マ", "パ", "ママ", "パパ", "同", "多", "異", "模", "仕", "両", "有",
]);
const COMMON_HIRAGANA_ENDINGS = ["おかあ", "おとう", "かあ", "とう", "みな", "おにい", "おねえ", "にい", "ねえ", "じい", "ばあ", "あか", "たく", "おこ", "おきゃく", "おくさ"];

function digitsOf(value: string): string {
  return value.replace(/\D/gu, "");
}

function isPhoneNumber(candidate: string): boolean {
  const digits = digitsOf(candidate);
  if (candidate.startsWith("+81")) return digits.length >= 11 && digits.length <= 12;
  return digits.startsWith("0") && digits.length >= 10 && digits.length <= 11;
}

function isHonorificName(candidate: string, next: string): boolean {
  const honorific = HONORIFIC.exec(candidate)?.[0] ?? "";
  const base = candidate.slice(0, candidate.length - honorific.length);
  if (COMMON_NOUN_BASES.has(base)) return false;
  if (!/^[ぁ-ゖ]+$/u.test(base)) return true;
  if (base.length < 2) return false;
  if (COMMON_HIRAGANA_ENDINGS.some((ending) => base.endsWith(ending))) return false;
  if (honorific === "ちゃん" && next === "と") return false;
  return !/^[ぁ-ゖ]$/u.test(next) || PARTICLE_AFTER_NAME.test(next);
}

function matches(pattern: RegExp, text: string): string[] {
  return [...text.matchAll(pattern)].map((match) => match[0].trim()).filter((value) => value.length > 0);
}

function honorificNames(text: string): string[] {
  return [...text.matchAll(HONORIFIC_NAME)]
    .filter((match) => isHonorificName(match[0], text.charAt((match.index ?? 0) + match[0].length)))
    .map((match) => match[0]);
}

const DETECTORS: readonly Detector[] = [
  { kind: "name", label: "名前", find: honorificNames },
  { kind: "phone", label: "電話番号", find: (text) => matches(PHONE, text).filter(isPhoneNumber) },
  { kind: "email", label: "メールアドレス", find: (text) => matches(EMAIL, text) },
  { kind: "postal", label: "郵便番号", find: (text) => matches(POSTAL, text) },
  { kind: "address", label: "住所", find: (text) => matches(ADDRESS, text) },
];

const KEPT_PREFIX = /^(?:〒|郵便番号[:\s]*)/u;

export function maskPrivacyExcerpt(kind: PrivacyHintKind, excerpt: string): string {
  const prefix = kind === "postal" ? (KEPT_PREFIX.exec(excerpt)?.[0] ?? "") : "";
  const suffix = kind === "name" ? (HONORIFIC.exec(excerpt)?.[0] ?? "") : "";
  const body = excerpt.slice(prefix.length, excerpt.length - suffix.length);
  return `${prefix}${body.replace(/[\p{L}\p{N}]/gu, MASK)}${suffix}`;
}

export function findPrivacyHints(inputs: readonly string[]): readonly PrivacyHint[] {
  const text = inputs.map((input) => input.normalize("NFKC")).join("\n");
  const hints: PrivacyHint[] = [];
  for (const detector of DETECTORS) {
    const found = detector.find(text);
    if (found.length === 0) continue;
    const masked = [...new Set(found)].map((excerpt) => maskPrivacyExcerpt(detector.kind, excerpt));
    hints.push({ kind: detector.kind, label: detector.label, masked });
  }
  return hints;
}

export const PRIVACY_HINTS_LEAD = "入力に個人情報らしい文字があります。生成に必要なものだけ残してから続けてください。ここで確認するだけでは生成を開始しません。";

export function privacyHintText(hint: PrivacyHint): string {
  const shown = hint.masked.slice(0, MASKED_EXCERPT_LIMIT).join("、");
  const rest = hint.masked.length - MASKED_EXCERPT_LIMIT;
  return `${hint.label}らしい文字があります（${shown}${rest > 0 ? ` ほか${rest}件` : ""}）`;
}
