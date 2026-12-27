export type PrivacyHintKind = "name" | "email" | "phone" | "postal" | "address";

export interface PrivacyHint {
  readonly kind: PrivacyHintKind;
  readonly masked: readonly string[];
}

interface Detector {
  readonly kind: PrivacyHintKind;
  readonly pattern: RegExp;
  readonly accept: (match: RegExpExecArray, text: string) => string | null;
  readonly consumesSpan: boolean;
}

const PRIVACY_HINT_LABELS: Readonly<Record<PrivacyHintKind, string>> = {
  name: "名前",
  email: "メールアドレス",
  phone: "電話番号",
  postal: "郵便番号",
  address: "住所",
};

const MASK = "●";
const MASKED_EXCERPT_LIMIT = 3;

const DASH_BETWEEN_DIGITS = /(?<=\d)[ー‐‑‒–—―−－ｰ](?=\d)/gu;
const NOT_QUANTITY_AFTER = /(?![\d-]|[円人名個枚歳才年月日時分%])/u.source;
const NOT_AFTER_NUMBER_LABEL = /(?<!番号[: \t]*|ID[: \t]*|No\.?[: \t]*|口座[: \t]*)/u.source;
const PLACE_STEM = /[\p{Script=Han}ぁ-ゖァ-ヶー]{0,8}?/u.source;

const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}(?![A-Za-z0-9-])/gu;
const PHONE = new RegExp(`(?<![\\d+-])${NOT_AFTER_NUMBER_LABEL}(?:\\+81[- \\t]?|\\(?0)\\d{0,10}(?:[-(). \\t]{1,3}\\d{1,10}){0,3}(?![\\d-])`, "gu");
const PHONE_DIGIT_GROUP = /\d+/gu;
const POSTAL_MARKED = /(?:〒|郵便番号[: \t]*)[ \t]*\d{3}-?\d{4}(?![\d-])/gu;
const POSTAL_BARE = new RegExp(`(?<![\\d〒-])${NOT_AFTER_NUMBER_LABEL}\\d{3}-\\d{4}${NOT_QUANTITY_AFTER}`, "gu");
const ADDRESS_CHOME_BANCHI = new RegExp(`(?:\\p{Script=Han}{1,12}?[都道府県市区町村郡])?${PLACE_STEM}(?:\\d+|[一二三四五六七八九十]+)[ \\t]*(?:丁目|番地|番(?=[ \\t]*\\d+[ \\t]*号))(?:[ \\t]*\\d+[ \\t]*(?:番地|番|号|-))*(?:[ \\t]*\\d+)?`, "gu");
const ADDRESS_HYPHENATED = new RegExp(`\\p{Script=Han}{1,12}?[都道府県市区町村郡]${PLACE_STEM}\\d+(?:-\\d+){1,2}${NOT_QUANTITY_AFTER}`, "gu");
const HONORIFIC_NAME = /(?:\p{Script=Han}{1,6}|[ァ-ヶー]{1,8}|[ぁ-ゖ]{1,8}?)[ \t]?(?:ちゃん|くん|君|さん|さま|様)(?!(?![宅宛])\p{Script=Han})/gu;
const HONORIFIC = /[ \t]?(?:ちゃん|くん|君|さん|さま|様)$/u;
const HONORIFIC_INSIDE = /ちゃん|くん|さん|さま/u;
const PARTICLE = /^[はがをにへとのもやよねっかでだ]$/u;
const LEADING_PARTICLE = /^[はがをにへとのもやよねかでだ]/u;

const COMPOUND_WORDS_ENDING_IN_SAMA = new Set(["同", "多", "異", "模", "仕", "両", "有"]);
const COMMON_KANJI_BASES = new Set([
  "母", "父", "皆", "子", "親御", "客", "赤", "奥", "姉", "兄", "弟", "妹", "祖父", "祖母", "皆々", "各位",
  "神", "仏", "王", "坊", "嬢", "隣", "大家", "相手", "先方", "王子", "姫", "苦労", "世話", "馳走", "陰", "疲",
  "先生", "先生方", "年中", "年長", "年少", "担当", "担任", "運転手", "学生", "生徒", "子供", "両親", "主人", "旦那", "大工", "父兄",
]);
const NAME_UNLIKELY_LAST_KANJI = /(?:組|屋|師|士|員|者|児|族|係)$/u;
const COMMON_KATAKANA_BASES = new Set(["マ", "パ", "ママ", "パパ", "サンタ"]);
const COMMON_HIRAGANA_TAILS = [
  "おかあ", "おとう", "みな", "みんな", "おにい", "おねえ", "おじい", "おばあ", "たく", "おこ", "おきゃく", "おくさ",
  "いもうと", "おとうと", "ごちそう", "おまわり", "おつかれ", "ごくろう", "おせわ", "おひさま", "ほいくえん", "おともだち",
];
const COMMON_HIRAGANA_WORDS = new Set(["かあ", "とう", "にい", "ねえ", "じい", "ばあ", "あか", "かみ", "おう", "ひさま"]);
const ANIMAL_AND_ROLE_READINGS = new Set([
  "ぞう", "らいおん", "きりん", "ぱんだ", "ごりら", "こあら", "かんがるー", "かば", "わに", "しまうま", "ちーたー", "とら",
  "くま", "こぐま", "しか", "こじか", "うさぎ", "さる", "こざる", "たぬき", "こだぬき", "きつね", "りす", "ねずみ", "もぐら",
  "はりねずみ", "おおかみ", "いぬ", "ねこ", "わん", "わんわん", "にゃん", "にゃんこ", "ぶた", "ひつじ", "やぎ", "ろば", "らくだ",
  "にわとり", "ひよこ", "あひる", "ぺんぎん", "ふくろう", "からす", "はと", "すずめ", "うぐいす", "かも", "こがも",
  "いるか", "くじら", "あざらし", "らっこ", "さめ", "たこ", "いか", "かに", "えび", "さかな", "きんぎょ", "めだか",
  "かめ", "かえる", "おたまじゃくし", "へび", "とかげ", "かたつむり", "ちょう", "ちょうちょ", "はち", "とんぼ",
  "せみ", "かぶとむし", "くわがた", "てんとうむし", "ばった", "こおろぎ", "ほたる", "だんごむし", "くも", "となかい",
  "おに", "ひめ", "おうじ", "じょおう", "まじょ", "まほうつかい", "ようせい", "にんじゃ", "かいぞく", "おばけ", "ゆうれい",
  "かっぱ", "てんぐ", "こびと", "きょうりゅう", "かいじゅう", "ろぼっと", "ゆきだるま", "おつき", "おほし", "たいよう", "にじ",
]);
const ANIMAL_READINGS_ALSO_IN_NAMES = new Set(["うま", "うし", "あり"]);
const ANIMAL_AND_ROLE_KANJI = new Set([
  "象", "猿", "兎", "狸", "狐", "猫", "犬", "豚", "羊", "鹿", "虎", "獅子", "蛙", "鬼", "魔女", "忍者", "海賊", "妖精",
  "恐竜", "怪獣", "太陽", "虹",
]);
const KATAKANA_TO_HIRAGANA_OFFSET = 0x60;
const HONORIFIC_PREFIX = /^[おご]/u;
const WORD_BOUNDARY_BEFORE_ANIMAL = /^[はがをにへとのもやよねかでだな]$/u;
const ANIMAL_AND_ROLE_PREFIX = /^(?:[おご]|こ(?=.))/u;

function isPhoneNumber(candidate: string): boolean {
  const digits = candidate.replace(/\D/gu, "");
  if (candidate.startsWith("+81")) return digits.length >= 11 && digits.length <= 12;
  return digits.startsWith("0") && !digits.startsWith("00") && digits.length >= 10 && digits.length <= 11;
}

function longestPhonePrefix(match: RegExpExecArray): string | null {
  const groupEnds = [...match[0].matchAll(PHONE_DIGIT_GROUP)].map((group) => group.index + group[0].length);
  const prefix = groupEnds.reverse().map((end) => match[0].slice(0, end)).find(isPhoneNumber);
  return prefix ?? null;
}

function toHiragana(base: string): string {
  return base.replace(/[ァ-ヶ]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - KATAKANA_TO_HIRAGANA_OFFSET));
}

function wordsAfterParticles(base: string, reading: string): readonly string[] {
  if (!/^[ぁ-ゖ]+$/u.test(base)) return [reading];
  const afterParticles = [...reading].flatMap((char, index) => (WORD_BOUNDARY_BEFORE_ANIMAL.test(char) ? [reading.slice(index + 1)] : []));
  return [reading, ...afterParticles.filter((word) => word.length > 0)];
}

function isAnimalOrRole(base: string): boolean {
  if (ANIMAL_AND_ROLE_KANJI.has(base)) return true;
  const reading = toHiragana(base);
  if (ANIMAL_READINGS_ALSO_IN_NAMES.has(reading.replace(HONORIFIC_PREFIX, ""))) return true;
  return wordsAfterParticles(base, reading)
    .flatMap((word) => [word, word.replace(ANIMAL_AND_ROLE_PREFIX, "")])
    .some((word) => ANIMAL_AND_ROLE_READINGS.has(word));
}

function isCommonNounBase(base: string, honorific: string): boolean {
  if (isAnimalOrRole(base)) return true;
  if (COMMON_KANJI_BASES.has(base) || COMMON_KATAKANA_BASES.has(base) || NAME_UNLIKELY_LAST_KANJI.test(base)) return true;
  return honorific === "様" && COMPOUND_WORDS_ENDING_IN_SAMA.has(base);
}

function isCommonHiraganaPhrase(base: string, honorific: string, next: string): boolean {
  if (base.length < 2) return true;
  if (COMMON_HIRAGANA_TAILS.some((tail) => base.endsWith(tail))) return true;
  if (COMMON_HIRAGANA_WORDS.has(base.replace(/^[おご]/u, "")) || COMMON_HIRAGANA_WORDS.has(base.replace(LEADING_PARTICLE, ""))) return true;
  if (honorific === "ちゃん" && next === "と" && PARTICLE.test(base.slice(-1))) return true;
  return /^[ぁ-ゖ]$/u.test(next) && !PARTICLE.test(next);
}

function honorificName(match: RegExpExecArray, text: string): string | null {
  const candidate = match[0];
  const next = text.charAt(match.index + candidate.length);
  const honorificWithSpace = HONORIFIC.exec(candidate)?.[0] ?? "";
  const honorific = honorificWithSpace.trim();
  const base = candidate.slice(0, candidate.length - honorificWithSpace.length).split(HONORIFIC_INSIDE).at(-1) ?? "";
  if (isCommonNounBase(base, honorific)) return null;
  if (/^[ぁ-ゖ]+$/u.test(base) && isCommonHiraganaPhrase(base, honorific, next)) return null;
  return `${base}${honorificWithSpace}`;
}

const wholeMatch = (match: RegExpExecArray): string => match[0];

const DETECTORS: readonly Detector[] = [
  { kind: "name", pattern: HONORIFIC_NAME, accept: honorificName, consumesSpan: false },
  { kind: "email", pattern: EMAIL, accept: wholeMatch, consumesSpan: true },
  { kind: "phone", pattern: PHONE, accept: longestPhonePrefix, consumesSpan: true },
  { kind: "postal", pattern: POSTAL_MARKED, accept: wholeMatch, consumesSpan: true },
  { kind: "postal", pattern: POSTAL_BARE, accept: wholeMatch, consumesSpan: true },
  { kind: "address", pattern: ADDRESS_CHOME_BANCHI, accept: wholeMatch, consumesSpan: true },
  { kind: "address", pattern: ADDRESS_HYPHENATED, accept: wholeMatch, consumesSpan: true },
];

const KINDS_IN_ORDER: readonly PrivacyHintKind[] = ["name", "email", "phone", "postal", "address"];
const KEPT_POSTAL_PREFIX = /^(?:〒|郵便番号[: \t]*)/u;

function maskExcerpt(kind: PrivacyHintKind, excerpt: string): string {
  const prefix = kind === "postal" ? (KEPT_POSTAL_PREFIX.exec(excerpt)?.[0] ?? "") : "";
  const suffix = kind === "name" ? (HONORIFIC.exec(excerpt)?.[0] ?? "") : "";
  const body = excerpt.slice(prefix.length, excerpt.length - suffix.length);
  return `${prefix}${body.replace(/[\p{L}\p{N}]/gu, MASK)}${suffix.trim()}`;
}

function blank(text: string, start: number, length: number): string {
  return text.slice(0, start) + " ".repeat(length) + text.slice(start + length);
}

function detectInOneInput(input: string): readonly (readonly [PrivacyHintKind, string])[] {
  let remaining = input.normalize("NFKC").replace(DASH_BETWEEN_DIGITS, "-");
  const found: (readonly [PrivacyHintKind, string])[] = [];
  for (const detector of DETECTORS) {
    let next = remaining;
    for (const match of remaining.matchAll(detector.pattern)) {
      const excerpt = detector.accept(match, remaining);
      if (excerpt === null) continue;
      found.push([detector.kind, excerpt]);
      if (detector.consumesSpan) next = blank(next, match.index, excerpt.length);
    }
    remaining = next;
  }
  return found;
}

export function findPrivacyHints(inputs: readonly string[]): readonly PrivacyHint[] {
  const found = inputs.flatMap(detectInOneInput);
  return KINDS_IN_ORDER.flatMap((kind) => {
    const excerpts = [...new Set(found.filter(([foundKind]) => foundKind === kind).map(([, excerpt]) => excerpt))];
    return excerpts.length === 0 ? [] : [{ kind, masked: excerpts.map((excerpt) => maskExcerpt(kind, excerpt)) }];
  });
}

export const PRIVACY_CHECK_DOES_NOT_GENERATE = "ここで確認するだけでは生成を開始しません。";
export const PRIVACY_HINTS_FOUND = "入力に個人情報らしい文字があります。生成に必要なものだけ残してから続けてください。";
export const PRIVACY_HINTS_LEAD = `${PRIVACY_HINTS_FOUND}${PRIVACY_CHECK_DOES_NOT_GENERATE}`;

export interface PrivacyHintLine {
  readonly heading: string;
  readonly masked: string;
  readonly spoken: string;
}

export function privacyHintLine(hint: PrivacyHint): PrivacyHintLine {
  const rest = hint.masked.length - MASKED_EXCERPT_LIMIT;
  return {
    heading: `${PRIVACY_HINT_LABELS[hint.kind]}らしい文字があります`,
    masked: `（${hint.masked.slice(0, MASKED_EXCERPT_LIMIT).join("、")}${rest > 0 ? ` ほか${rest}件` : ""}）`,
    spoken: `（伏せ字で${hint.masked.length}か所）`,
  };
}
