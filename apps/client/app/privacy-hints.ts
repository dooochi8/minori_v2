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
const HONORIFIC_NAME = /(?:(?<han>\p{Script=Han}{1,6})|(?<katakana>[ァ-ヶー]{1,8})|(?<hiragana>[ぁ-ゖ]{1,8}?))[ \t]?(?:ちゃん|くん|君|さん|さま|様)(?!(?![宅宛])\p{Script=Han})/gu;
const HONORIFIC = /[ \t]?(?:ちゃん|くん|君|さん|さま|様)$/u;
const AFTER_HONORIFIC = /(?:ちゃん|くん|君|さん|さま|様)$/u;
const PARTICLE = /^[はがをにへとのもやよねっかでだ]$/u;
const LEADING_PARTICLE = /^[はがをにへとのもやよねかでだ]/u;
const POLITE_PREFIX = /^お/u;
const PARTICLES_INSIDE_A_PHRASE = /[のな]/gu;
const KANJI_YOUNG_PREFIX = /^子(?=.)/u;

const COMPOUND_WORDS_ENDING_IN_SAMA = new Set(["同", "多", "異", "模", "仕", "両", "有"]);
const COMMON_KANJI_BASES = new Set([
  "母", "父", "皆", "子", "親御", "客", "赤", "奥", "姉", "兄", "弟", "妹", "祖父", "祖母", "皆々", "各位",
  "神", "仏", "王", "坊", "嬢", "隣", "大家", "相手", "先方", "王子", "姫", "苦労", "世話", "馳走", "陰", "疲",
  "先生", "先生方", "年中", "年長", "年少", "担当", "担任", "運転手", "学生", "生徒", "子供", "両親", "主人", "旦那", "大工", "父兄",
  "象", "猿", "兎", "狸", "狐", "猫", "犬", "豚", "羊", "鹿", "獅子", "蛙", "鳥", "魚", "蟻", "鬼", "魔女", "忍者", "海賊", "妖精",
  "恐竜", "怪獣",
]);
const NAME_UNLIKELY_LAST_KANJI = /(?:組|屋|師|士|員|者|児|族|係)$/u;
const COMMON_HIRAGANA_TAILS = [
  "おかあ", "おとう", "みな", "みんな", "おにい", "おねえ", "おじい", "おばあ", "たく", "おこ", "おきゃく", "おくさ",
  "いもうと", "おとうと", "ごちそう", "おまわり", "おつかれ", "ごくろう", "おせわ", "おひさま", "ほいくえん", "おともだち",
];
const COMMON_KATAKANA_BASES = new Set(["マ", "パ", "ママ", "パパ", "サンタ"]);
const COMMON_HIRAGANA_WORDS = new Set(["かあ", "とう", "にい", "ねえ", "じい", "ばあ", "あか", "かみ", "おう", "ひさま"]);
const ANIMAL_AND_ROLE_WORDS = new Set([
  "ぞう", "らいおん", "きりん", "ぱんだ", "ごりら", "こあら", "かんがるー", "かば", "わに", "しまうま", "ちーたー",
  "くま", "しろくま", "こぐま", "しか", "こじか", "うさぎ", "しろうさぎ", "こうさぎ", "さる", "こざる", "たぬき", "こだぬき",
  "きつね", "りす", "ねずみ", "もぐら", "はりねずみ", "おおかみ", "いぬ", "こいぬ", "ねこ", "こねこ", "くろねこ", "わん",
  "わんわん", "にゃん", "にゃんこ", "ぶた", "こぶた", "ひつじ", "こひつじ", "やぎ", "こやぎ", "ろば", "らくだ",
  "にわとり", "ひよこ", "あひる", "ぺんぎん", "ふくろう", "からす", "はと", "うぐいす", "かも", "こがも",
  "くじら", "あざらし", "らっこ", "さめ", "たこ", "いか", "かに", "えび", "さかな", "きんぎょ", "めだか",
  "かめ", "うみがめ", "かえる", "おたまじゃくし", "へび", "とかげ", "かたつむり", "ちょうちょ", "はち", "ありんこ", "とんぼ",
  "せみ", "かぶとむし", "くわがた", "てんとうむし", "ばった", "こおろぎ", "だんごむし", "あおむし", "いもむし", "くも", "となかい",
  "おに", "あかおに", "あおおに", "おひめ", "しらゆきひめ", "にんぎょひめ", "かぐやひめ", "おうじ", "じょおう", "まじょ",
  "まほうつかい", "にんじゃ", "かいぞく", "おばけ", "ゆうれい", "かっぱ", "てんぐ", "こびと", "きょうりゅう", "かいじゅう",
  "ろぼっと", "だるま", "ゆきだるま", "おつき", "おほし",
]);
const HIRAGANA_ONLY_WHOLE_WORDS = new Set(["あり", "うま", "うし"]);
const KATAKANA_TO_HIRAGANA_OFFSET = 0x60;

type NameScript = "han" | "katakana" | "hiragana";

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

function toHiragana(katakana: string): string {
  return katakana.replace(/[ァ-ヶ]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - KATAKANA_TO_HIRAGANA_OFFSET));
}

function animalOrRoleCandidates(reading: string, followsHonorific: boolean): readonly string[] {
  const afterInnerParticles = [...reading.matchAll(PARTICLES_INSIDE_A_PHRASE)].map((particle) => reading.slice(particle.index + 1));
  const phrases = [reading, ...afterInnerParticles, ...(followsHonorific ? [reading.replace(LEADING_PARTICLE, "")] : [])];
  return phrases.flatMap((phrase) => [phrase, phrase.replace(POLITE_PREFIX, "")]);
}

function isAnimalOrRole(reading: string, followsHonorific: boolean): boolean {
  return animalOrRoleCandidates(reading, followsHonorific).some((word) => ANIMAL_AND_ROLE_WORDS.has(word));
}

function isCommonKatakanaBase(base: string): boolean {
  const reading = toHiragana(base);
  return COMMON_KATAKANA_BASES.has(base) || ANIMAL_AND_ROLE_WORDS.has(reading) || ANIMAL_AND_ROLE_WORDS.has(reading.replace(POLITE_PREFIX, ""));
}

function isCommonKanjiBase(base: string, honorific: string): boolean {
  if (COMMON_KANJI_BASES.has(base) || COMMON_KANJI_BASES.has(base.replace(KANJI_YOUNG_PREFIX, ""))) return true;
  if (NAME_UNLIKELY_LAST_KANJI.test(base)) return true;
  return honorific === "様" && COMPOUND_WORDS_ENDING_IN_SAMA.has(base);
}

function isCommonHiraganaPhrase(base: string, honorific: string, next: string, followsHonorific: boolean): boolean {
  if (base.length < 2) return true;
  if (COMMON_HIRAGANA_TAILS.some((tail) => base.endsWith(tail))) return true;
  const word = followsHonorific ? base.replace(LEADING_PARTICLE, "") : base;
  if (COMMON_HIRAGANA_WORDS.has(word) || COMMON_HIRAGANA_WORDS.has(word.replace(POLITE_PREFIX, ""))) return true;
  if (HIRAGANA_ONLY_WHOLE_WORDS.has(base.replace(POLITE_PREFIX, "")) || isAnimalOrRole(base, followsHonorific)) return true;
  if (honorific === "ちゃん" && next === "と" && PARTICLE.test(base.slice(-1))) return true;
  return /^[ぁ-ゖ]$/u.test(next) && !PARTICLE.test(next);
}

function isCommonNoun(script: NameScript, base: string, honorific: string, next: string, followsHonorific: boolean): boolean {
  if (script === "han") return isCommonKanjiBase(base, honorific);
  if (script === "katakana") return isCommonKatakanaBase(base);
  return isCommonHiraganaPhrase(base, honorific, next, followsHonorific);
}

function nameScript(groups: Readonly<Record<string, string | undefined>>): NameScript {
  if (groups.han !== undefined) return "han";
  return groups.katakana !== undefined ? "katakana" : "hiragana";
}

function honorificName(match: RegExpExecArray, text: string): string | null {
  const candidate = match[0];
  const next = text.charAt(match.index + candidate.length);
  const followsHonorific = AFTER_HONORIFIC.test(text.slice(0, match.index));
  const honorificWithSpace = HONORIFIC.exec(candidate)?.[0] ?? "";
  const base = candidate.slice(0, candidate.length - honorificWithSpace.length);
  const script = nameScript(match.groups ?? {});
  if (isCommonNoun(script, base, honorificWithSpace.trim(), next, followsHonorific)) return null;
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
