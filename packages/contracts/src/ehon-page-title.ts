const PAGE_SECTION_SEPARATOR = /\s[-‐–—―>]+\s|[|/»›]/u;
const SUBTITLE_SEPARATOR = /([:~〜\-‐–—―()[\]{}<>「」『』【】〔〕〈〉《》])|\s+/u;
const LIST_PAGE_WORD = /一覧|まとめ|おすすめ|ランキング|検索結果|リスト|ベスト|特集|セット|全巻|感想|レビュー|ぬりえ|ぬり絵|塗り絵|パズル|グッズ|[\d一二三四五六七八九十百]+(?:選|冊|作品|点)|^の?シリーズ/u;
const CREDIT_WORD = /^(?:作|絵|え|文|著|訳|編|者|監修|さく|ぶん|やく|出版社|発行)+$/u;
const CREDIT_SUFFIX = /(?:作|絵|え|文|著|訳|編|監修|さく|ぶん|やく)+$/u;
const BOOK_KIND_WORD = /^(?:絵本|えほん|新装版|新版|改訂版|改訂新版|大型絵本|大型本|ボードブック)+$/u;
const BOOK_LABEL_WORD = /.(?:傑作集|絵本|えほん|シリーズ|双書|選書|文庫|コレクション|セレクション|昔話|民話|書店|書房|出版|出版社|図書館)$/u;
const NAME_SEPARATOR = /[・,、&;:()[\]{}<>「」『』【】〔〕〈〉《》/|]+/u;
const NAME_WORDS_MAX = 8;
const ANOTHER_BOOK_SHARED_LENGTH = 4;
const TITLE_REMARK = /\s*(?:\([^()]*\)|\[[^[\]]*\]|【[^【】]*】|〈[^〈〉]*〉|《[^《》]*》|<[^<>]*>)\s*$/u;
const SUBTITLE = /\s*[:~〜].*$/u;

interface CreditedBook {
  readonly title: string;
  readonly author: string;
  readonly publisher: string;
}

interface PageTitleWord {
  readonly text: string;
  readonly comparable: string;
  readonly opensPart: boolean;
}

export function comparableText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\p{Z}\s]/gu, "")
    .replace(/[ァ-ヶ]/gu, (katakana) => String.fromCodePoint((katakana.codePointAt(0) ?? 0) - 0x60));
}

function sectionWords(section: string): readonly PageTitleWord[] {
  const words: PageTitleWord[] = [];
  let opensPart = true;
  for (const text of section.split(SUBTITLE_SEPARATOR)) {
    if (text === undefined) continue;
    const comparable = comparableText(text);
    if (SUBTITLE_SEPARATOR.test(text)) opensPart = true;
    else if (comparable !== "") {
      words.push({ text, comparable, opensPart });
      opensPart = false;
    }
  }
  return words;
}

function creditNames({ author, publisher }: CreditedBook): ReadonlySet<string> {
  const names = [author, publisher].flatMap((credit) => credit.normalize("NFKC").split(NAME_SEPARATOR))
    .flatMap((name) => [name, ...name.split(/\s+/u)])
    .filter((name) => !CREDIT_WORD.test(name.trim()))
    .flatMap((name) => [name, name.replace(CREDIT_SUFFIX, "")]);
  return new Set(names.map(comparableText).filter((name) => name !== ""));
}

function leadingNameLength(texts: readonly string[], names: ReadonlySet<string>): number {
  let joined = "";
  let length = 0;
  for (const [index, text] of texts.entries()) {
    joined += text;
    if (names.has(comparableText(joined)) || names.has(comparableText(joined.replace(CREDIT_SUFFIX, "")))) length = index + 1;
  }
  return length;
}

function describesBook(words: readonly PageTitleWord[], names: ReadonlySet<string>): boolean {
  const texts = words.flatMap(({ text }) => text.split(NAME_SEPARATOR)).filter((text) => comparableText(text) !== "");
  let named = false;
  let credited = false;
  for (let index = 0; index < texts.length;) {
    const text = texts[index] ?? "";
    const nameLength = leadingNameLength(texts.slice(index, index + NAME_WORDS_MAX), names);
    if (nameLength > 0) named = true;
    else if (CREDIT_WORD.test(text)) credited = true;
    else if (LIST_PAGE_WORD.test(text) || !(BOOK_KIND_WORD.test(text) || BOOK_LABEL_WORD.test(text))) return false;
    index += Math.max(nameLength, 1);
  }
  return named || !credited;
}

function sharedStartLength(left: string, right: string): number {
  const other = [...right];
  const differs = [...left].findIndex((character, index) => character !== other[index]);
  return differs === -1 ? [...left].length : differs;
}

function namesAnotherBook(words: readonly PageTitleWord[], wanted: string, names: ReadonlySet<string>): boolean {
  const [first] = words;
  return first !== undefined && !wanted.startsWith(first.comparable)
    && sharedStartLength(first.comparable, wanted) >= ANOTHER_BOOK_SHARED_LENGTH && !describesBook(words, names);
}

function titleRuns(words: readonly PageTitleWord[], wanted: string): readonly (readonly [start: number, end: number])[] {
  return words.flatMap((_word, start) => {
    let joined = "";
    for (let end = start; end < words.length && wanted.startsWith(joined); end += 1) {
      joined += words[end]?.comparable ?? "";
      if (joined === wanted) return [[start, end + 1] as const];
    }
    return [];
  });
}

function pageIsAbout(title: string, sections: readonly (readonly PageTitleWord[])[], names: ReadonlySet<string>, publisher: string): boolean {
  const wanted = comparableText(title);
  if (wanted === "" || CREDIT_WORD.test(title) || BOOK_KIND_WORD.test(title) || wanted === comparableText(publisher)) return false;
  return sections.some((words) => {
    const runs = titleRuns(words, wanted);
    if (runs.length === 0) return false;
    const others = sections.filter((section) => section !== words);
    if (others.some((section) => section.some(({ text }) => LIST_PAGE_WORD.test(text)) || namesAnotherBook(section, wanted, names))) return false;
    return runs.some(([start, end]) => {
      const opening = words.slice(0, start + 1).map(({ opensPart }) => opensPart).lastIndexOf(true);
      return !words.slice(0, opening).some(({ text }) => LIST_PAGE_WORD.test(text))
        && describesBook(words.slice(opening, start), names) && describesBook(words.slice(end), names);
    });
  });
}

export function withoutTitleRemark(title: string): string {
  return title.normalize("NFKC").replace(TITLE_REMARK, "");
}

export function titleConfirmedByPage(book: CreditedBook, pageTitle: string): string | null {
  const sections = pageTitle.normalize("NFKC").split(PAGE_SECTION_SEPARATOR).map(sectionWords);
  const names = creditNames(book);
  const spellings = [book.title, withoutTitleRemark(book.title), book.title.normalize("NFKC").replace(SUBTITLE, "")];
  return spellings.find((title) => pageIsAbout(title, sections, names, book.publisher)) ?? null;
}
