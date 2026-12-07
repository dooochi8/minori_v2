export type PrivacyHintKind = "name" | "phone" | "email" | "postal" | "address";

export interface PrivacyHint {
  readonly kind: PrivacyHintKind;
  readonly label: string;
  readonly masked: readonly string[];
}

interface Detector {
  readonly kind: PrivacyHintKind;
  readonly label: string;
  readonly pattern: RegExp;
  readonly accept: (match: RegExpExecArray, text: string) => string | null;
}

const MASK = "●";
const MASKED_EXCERPT_LIMIT = 3;

const DASH_BETWEEN_DIGITS = /(?<=\d)[ー‐‑‒–—―−－ｰ](?=\d)/gu;
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}(?![A-Za-z0-9-])/gu;
const PHONE = /(?<![\d+-])(?:\+81[- \t]?|\(?0)\d{0,10}(?:[-(). \t]{1,2}\d{1,10}){0,3}(?![\d-])/gu;
const PHONE_GROUP = /\d+/gu;
const POSTAL = /(?:〒|郵便番号[: \t]*)[ \t]*\d{3}-?\d{4}(?![\d-])|(?<![\d-]|番号[: \t]*|ID[: \t]*|No\.?[: \t]*)\d{3}-\d{4}(?![\d-]|[円人名個枚歳才年月日時分%])/gu;
const ADDRESS = /(?:\p{Script=Han}{1,12}?[都道府県市区町村郡])?[\p{Script=Han}ぁ-ゖァ-ヶー]{0,8}?(?:\d+|[一二三四五六七八九十]+)[ \t]*(?:丁目|番地|番(?=[ \t]*\d+[ \t]*号))(?:[ \t]*\d+[ \t]*(?:番地|番|号|-))*(?:[ \t]*\d+)?|\p{Script=Han}{1,12}?[都道府県市区町村郡][\p{Script=Han}ぁ-ゖァ-ヶー]{0,8}?\d+(?:-\d+){1,2}(?![\d-]|[円人名個枚歳才年月日時分%])/gu;
const HONORIFIC_NAME = /(?:\p{Script=Han}{1,6}|[ァ-ヶー]{1,8}|[ぁ-ゖ]{1,8})[ \t]?(?:ちゃん|くん|君|さん|さま|様)(?!(?![宅宛])\p{Script=Han})/gu;
const HONORIFIC = /[ \t]?(?:ちゃん|くん|君|さん|さま|様)$/u;
const PARTICLE_AFTER_NAME = /^[はがをにへとのもやよねっかでだ]$/u;

const COMMON_NOUN_BASES = new Set([
  "母", "父", "皆", "子", "親御", "客", "赤", "奥", "姉", "兄", "弟", "妹", "祖父", "祖母", "先生", "皆々", "各位",
  "神", "仏", "王", "坊", "嬢", "隣", "大家", "相手", "先方", "同", "多", "異", "模", "仕", "両", "有",
  "苦労", "世話", "馳走", "陰", "疲", "王子", "姫",
  "マ", "パ", "ママ", "パパ", "サンタ",
]);
const COMMON_KANJI_ENDINGS = /(?:組|屋|師|士|員|者|手|長|中|少|児|当|生|族|係|方)$/u;
const COMMON_HIRAGANA_ENDINGS = [
  "おかあ", "おとう", "かあ", "とう", "みな", "おにい", "おねえ", "にい", "ねえ", "じい", "ばあ", "あか", "たく", "おこ", "おきゃく", "おくさ",
  "いもうと", "おとうと", "ごちそう", "おう", "かみ", "くま", "うさぎ", "さる", "ひさま", "おまわり", "おつかれ", "ごくろう", "おせわ",
];

function isPhoneNumber(candidate: string): boolean {
  const digits = candidate.replace(/\D/gu, "");
  if (candidate.startsWith("+81")) return digits.length >= 11 && digits.length <= 12;
  return digits.startsWith("0") && !digits.startsWith("00") && digits.length >= 10 && digits.length <= 11;
}

function phoneNumber(match: RegExpExecArray): string | null {
  const candidate = match[0];
  const groupEnds = [...candidate.matchAll(PHONE_GROUP)].map((group) => group.index + group[0].length);
  for (const end of groupEnds.reverse()) {
    const prefix = candidate.slice(0, end);
    if (isPhoneNumber(prefix)) return prefix;
  }
  return null;
}

function honorificName(match: RegExpExecArray, text: string): string | null {
  const candidate = match[0];
  const next = text.charAt(match.index + candidate.length);
  const honorific = HONORIFIC.exec(candidate)?.[0] ?? "";
  const base = candidate.slice(0, candidate.length - honorific.length);
  if (COMMON_NOUN_BASES.has(base) || COMMON_KANJI_ENDINGS.test(base)) return null;
  if (!/^[ぁ-ゖ]+$/u.test(base)) return candidate;
  if (base.length < 2 || COMMON_HIRAGANA_ENDINGS.some((ending) => base.endsWith(ending))) return null;
  if (honorific.trim() === "ちゃん" && next === "と") return null;
  return !/^[ぁ-ゖ]$/u.test(next) || PARTICLE_AFTER_NAME.test(next) ? candidate : null;
}

const DETECTORS: readonly Detector[] = [
  { kind: "name", label: "名前", pattern: HONORIFIC_NAME, accept: honorificName },
  { kind: "email", label: "メールアドレス", pattern: EMAIL, accept: (match) => match[0] },
  { kind: "phone", label: "電話番号", pattern: PHONE, accept: phoneNumber },
  { kind: "postal", label: "郵便番号", pattern: POSTAL, accept: (match) => match[0] },
  { kind: "address", label: "住所", pattern: ADDRESS, accept: (match) => match[0] },
];

const KEPT_PREFIX = /^(?:〒|郵便番号[: \t]*)/u;

export function maskPrivacyExcerpt(kind: PrivacyHintKind, excerpt: string): string {
  const prefix = kind === "postal" ? (KEPT_PREFIX.exec(excerpt)?.[0] ?? "") : "";
  const suffix = kind === "name" ? (HONORIFIC.exec(excerpt)?.[0] ?? "") : "";
  const body = excerpt.slice(prefix.length, excerpt.length - suffix.length);
  return `${prefix}${body.replace(/[\p{L}\p{N}]/gu, MASK)}${suffix.trim()}`;
}

function blank(text: string, start: number, length: number): string {
  return text.slice(0, start) + " ".repeat(length) + text.slice(start + length);
}

function detectInOneInput(input: string): ReadonlyMap<PrivacyHintKind, readonly string[]> {
  let remaining = input.normalize("NFKC").replace(DASH_BETWEEN_DIGITS, "-");
  const found = new Map<PrivacyHintKind, readonly string[]>();
  for (const detector of DETECTORS) {
    const excerpts: string[] = [];
    let next = remaining;
    for (const match of remaining.matchAll(detector.pattern)) {
      const excerpt = detector.accept(match, remaining);
      if (excerpt === null) continue;
      excerpts.push(excerpt.trim());
      if (detector.kind !== "name") next = blank(next, match.index, excerpt.length);
    }
    remaining = next;
    if (excerpts.length > 0) found.set(detector.kind, excerpts);
  }
  return found;
}

export function findPrivacyHints(inputs: readonly string[]): readonly PrivacyHint[] {
  const perInput = inputs.map(detectInOneInput);
  const hints: PrivacyHint[] = [];
  for (const detector of DETECTORS) {
    const excerpts = perInput.flatMap((found) => found.get(detector.kind) ?? []);
    if (excerpts.length === 0) continue;
    const masked = [...new Set(excerpts)].map((excerpt) => maskPrivacyExcerpt(detector.kind, excerpt));
    hints.push({ kind: detector.kind, label: detector.label, masked });
  }
  return hints;
}

export const PRIVACY_HINTS_LEAD = "入力に個人情報らしい文字があります。生成に必要なものだけ残してから続けてください。ここで確認するだけでは生成を開始しません。";

export interface PrivacyHintLine {
  readonly heading: string;
  readonly masked: string;
  readonly spoken: string;
}

export function privacyHintLine(hint: PrivacyHint): PrivacyHintLine {
  const rest = hint.masked.length - MASKED_EXCERPT_LIMIT;
  return {
    heading: `${hint.label}らしい文字があります`,
    masked: `（${hint.masked.slice(0, MASKED_EXCERPT_LIMIT).join("、")}${rest > 0 ? ` ほか${rest}件` : ""}）`,
    spoken: `（伏せ字で${hint.masked.length}か所）`,
  };
}
