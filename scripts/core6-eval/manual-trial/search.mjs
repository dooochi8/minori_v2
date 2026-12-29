export const PAGE_CHARS = 1_000;
export const PASSED_PAGES = 10;
export const WIDER_PAGES = 20;
export const WHOLE_GARDEN_MAX_BYTES = 45_000;
const SMALLEST_CUT = 500;
const QUESTION_TERMS = 30;
const REWRITE_TERMS = 40;
const SATURATION = 1.2;
const LENGTH_WEIGHT = 0.75;
const WORD_RUN = /[\p{L}\p{N}ー]+/gu;
const CONTENT_CHARACTER = /[\p{Script=Han}\p{Script=Katakana}a-z0-9]/u;

export const normalizeText = (text) => text.normalize("NFKC").replaceAll(/\r\n?/gu, "\n");
export const withoutSpaces = (text) => normalizeText(text).replaceAll(/\s+/gu, "");
export const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");

const searchable = (text) => withoutSpaces(text).toLowerCase();

function cutPosition(text) {
  if (text.length <= PAGE_CHARS) return text.length;
  const head = text.slice(0, PAGE_CHARS);
  const boundary = Math.max(head.lastIndexOf("\n"), head.lastIndexOf("。")) + 1;
  if (boundary >= SMALLEST_CUT) return boundary;
  return /[\uD800-\uDBFF]$/u.test(head) ? PAGE_CHARS - 1 : PAGE_CHARS;
}

function chunksOf(text) {
  const chunks = [];
  let rest = text.trim();
  while (rest !== "") {
    const position = cutPosition(rest);
    chunks.push(rest.slice(0, position).trim());
    rest = rest.slice(position).trim();
  }
  return chunks;
}

export function splitPages(document, text) {
  return normalizeText(text).split("\f").flatMap((pageText, index) =>
    chunksOf(pageText).map((chunk) => ({ document, page: index + 1, text: chunk })));
}

function pairsOf(text) {
  const pairs = new Set();
  for (const [run] of normalizeText(text).toLowerCase().matchAll(WORD_RUN)) {
    const characters = [...run];
    for (let index = 0; index + 1 < characters.length; index += 1) pairs.add(characters[index] + characters[index + 1]);
  }
  return [...pairs];
}

export function searchTerms(question, words = []) {
  const all = pairsOf(question);
  const content = all.filter((pair) => CONTENT_CHARACTER.test(pair));
  const fromWords = pairsOf(words.join("\n")).filter((pair) => CONTENT_CHARACTER.test(pair));
  return [...new Set([...(content.length > 0 ? content : all).slice(0, QUESTION_TERMS), ...fromWords.slice(0, REWRITE_TERMS)])];
}

const occurrences = (text, term) => text.split(term).length - 1;

export function rankPages(pages, terms) {
  const bodies = pages.map((page) => searchable(page.text));
  const averageLength = bodies.reduce((total, body) => total + body.length, 0) / bodies.length;
  const scores = pages.map(() => 0);
  for (const term of terms) {
    const counts = bodies.map((body) => occurrences(body, term));
    const containing = counts.filter((count) => count > 0).length;
    const rarity = Math.log(1 + (pages.length - containing + 0.5) / (containing + 0.5));
    counts.forEach((count, index) => {
      const lengthPenalty = 1 - LENGTH_WEIGHT + LENGTH_WEIGHT * bodies[index].length / averageLength;
      scores[index] += rarity * count * (SATURATION + 1) / (count + SATURATION * lengthPenalty);
    });
  }
  return pages
    .map((page, index) => ({ page, score: scores[index], index }))
    .filter(({ score }) => score > 0)
    .toSorted((left, right) => right.score - left.score || left.index - right.index)
    .map(({ page }) => page);
}

const pageHolds = (page, { document, page: number, quote }) =>
  page.document === document && page.page === number && withoutSpaces(page.text).includes(withoutSpaces(quote));

export const holdsEvidence = (page, evidence) => evidence.some((place) => pageHolds(page, place));

export function foundWithin(ranked, evidence, count) {
  return ranked.slice(0, count).some((page) => holdsEvidence(page, evidence));
}
