import { KINDS } from "./inputs.mjs";
import { readAnswer } from "./prompts.mjs";
import { BUDGET_JPY, MICROS_PER_JPY, answerKey, passedPages, rewriteKey, wordsOf } from "./run.mjs";
import { PASSED_PAGES, WHOLE_GARDEN_MAX_BYTES, WIDER_PAGES, foundWithin, holdsEvidence, rankPages, searchTerms, utf8Bytes } from "./search.mjs";

export const NEEDED_FOUND = 27;
const REWRITE_LIMIT_MS = 8_000;
const QUESTION_LIMIT_MS = 30_000;
const NARROWER_PAGES = 6;
const ANSWERABLE = Object.keys(KINDS).filter((kind) => kind !== "absent");

function answerOf(trial, ledger, question, words) {
  const rewritten = ledger.resultOf(rewriteKey(question));
  if (rewritten === null) return { kind: "waiting", sentences: [], dropped: [] };
  const pages = passedPages(trial, question, words);
  if (pages.length === 0) return { kind: "not_found", sentences: [], dropped: [] };
  const result = ledger.resultOf(answerKey(question));
  if (result === null) return { kind: "waiting", sentences: [], dropped: [] };
  const answer = result.outcome === "succeeded" ? readAnswer(result.output, pages) : null;
  if (answer === null) return { kind: "failed", sentences: [], dropped: [] };
  return { ...answer, sentences: answer.sentences.map((sentence) => ({ ...sentence, source: pages[sentence.page - 1] })) };
}

export function reviewQuestions(trial, ledger) {
  return trial.questions.map((question) => {
    const words = wordsOf(ledger, question);
    const isRewritten = ledger.resultOf(rewriteKey(question)) !== null;
    const withWords = rankPages(trial.pages, searchTerms(question.question, words ?? []));
    const withoutWords = rankPages(trial.pages, searchTerms(question.question));
    const answer = answerOf(trial, ledger, question, words);
    return {
      question, words, isRewritten, answer,
      found: {
        passed: isRewritten && foundWithin(withWords, question.evidence, PASSED_PAGES),
        wider: isRewritten && foundWithin(withWords, question.evidence, WIDER_PAGES),
        narrower: isRewritten && foundWithin(withWords, question.evidence, NARROWER_PAGES),
        withoutWords: foundWithin(withoutWords, question.evidence, PASSED_PAGES),
      },
      citesEvidence: answer.sentences.some(({ source }) => holdsEvidence(source, question.evidence)),
    };
  });
}

function timesOf(values) {
  if (values.length === 0) return null;
  const sorted = values.toSorted((left, right) => left - right);
  const middle = sorted.length / 2;
  const median = Number.isInteger(middle) ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[Math.floor(middle)];
  return { count: sorted.length, median, max: sorted.at(-1), over: (limit) => sorted.filter((value) => value > limit).length };
}

const count = (items, predicate) => items.filter(predicate).length;
const seconds = (milliseconds) => `${(milliseconds / 1_000).toFixed(1)}秒`;
const yen = (micros) => `${(micros / MICROS_PER_JPY).toFixed(2)}円`;
const idsOf = (reviews) => (reviews.length === 0 ? "なし" : reviews.map(({ question }) => question.id).join("、"));
const row = (cells) => `| ${cells.join(" | ")} |`;

function searchSection(reviews) {
  const rows = ANSWERABLE.map((kind) => [KINDS[kind], reviews.filter(({ question }) => question.kind === kind)]);
  const answerable = rows.flatMap(([, group]) => group);
  const cells = (group) => [group.length, ...["passed", "wider", "narrower", "withoutWords"].map((key) => count(group, ({ found }) => found[key]))];
  const found = count(answerable, (review) => review.found.passed);
  return [
    "## 正しいページが見つかった数",
    "",
    row(["質問", "問", `${PASSED_PAGES}ページ渡す`, `${WIDER_PAGES}ページ渡す`, `${NARROWER_PAGES}ページ渡す`, `言い換えなし（${PASSED_PAGES}ページ）`]),
    row(["---", "---", "---", "---", "---", "---"]),
    ...rows.map(([label, group]) => row([label, ...cells(group)])),
    row(["**合計**", ...cells(answerable)]),
    "",
    `- 合格線（${answerable.length}問中${NEEDED_FOUND}問）: ${found >= NEEDED_FOUND ? "届いた" : "届いていない"}（${found}問）`,
    `- ${PASSED_PAGES}ページで見つからなかった質問: ${idsOf(answerable.filter((review) => !review.found.passed))}`,
    `- 言い換えが使えなかった質問: ${idsOf(reviews.filter(({ words, isRewritten }) => isRewritten && words === null))}`,
  ];
}

const ANSWER_KINDS = { answered: "答えた", not_found: "見つかりませんでした", missing_citation: "根拠なしで失敗", failed: "失敗", waiting: "まだ" };

function answerSection(reviews) {
  const isAbsent = ({ question }) => question.kind === "absent";
  const groups = [["文書にある", reviews.filter((review) => !isAbsent(review))], ["文書に無い", reviews.filter(isAbsent)]];
  const [[, answerable], [, absent]] = groups;
  return [
    "## 答え",
    "",
    row(["質問", ...Object.values(ANSWER_KINDS)]),
    row(["---", ...Object.values(ANSWER_KINDS).map(() => "---")]),
    ...groups.map(([label, group]) => row([label, ...Object.keys(ANSWER_KINDS).map((kind) => count(group, ({ answer }) => answer.kind === kind))])),
    "",
    `- 正しいページを引用した答え: ${count(answerable, ({ citesEvidence }) => citesEvidence)}問`,
    `- 文書に無いのに答えた質問: ${idsOf(absent.filter(({ answer }) => answer.kind === "answered"))}`,
    `- 正しいページを渡したのに「見つかりませんでした」になった質問: ${idsOf(answerable.filter(({ found, answer }) => found.passed && answer.kind === "not_found"))}`,
    `- 根拠が原文に無く、落とした文: ${reviews.reduce((total, { answer }) => total + answer.dropped.length, 0)}文`,
  ];
}

function timeRow(label, times, limit) {
  if (times === null) return row([label, 0, "—", "—", "—"]);
  return row([label, times.count, seconds(times.median), seconds(times.max), limit === null ? "—" : `${times.over(limit)}回（${limit / 1_000}秒）`]);
}

function timeSection(trial, ledger) {
  const elapsed = (key) => ledger.resultOf(key)?.elapsedMs;
  const measured = (keys) => timesOf(keys.map(elapsed).filter((value) => value !== undefined));
  const both = trial.questions.map((question) => elapsed(rewriteKey(question)) + elapsed(answerKey(question))).filter((value) => !Number.isNaN(value));
  return [
    "## かかった時間",
    "",
    row(["呼び出し", "回", "中央値", "最大", "目安を超えた数"]),
    row(["---", "---", "---", "---", "---"]),
    timeRow("言い換え", measured(trial.questions.map(rewriteKey)), REWRITE_LIMIT_MS),
    timeRow("答え", measured(trial.questions.map(answerKey)), null),
    timeRow("言い換えと答えの合計", timesOf(both), QUESTION_LIMIT_MS),
    timeRow("スキャン（3ページずつ）", measured(trial.scanGroups.map(({ key }) => key)), null),
  ];
}

function scanSection(readings) {
  const checked = readings.filter(({ status }) => status === "checked");
  const read = readings.filter(({ text }) => text !== undefined);
  const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);
  const mistakes = sum(checked, "mistakes");
  const characters = sum(checked, "characters");
  return [
    "## スキャンの読み取り",
    "",
    `- 読み取れたページ: ${read.length}／${readings.length}（失敗${count(readings, ({ status }) => status === "failed")}、まだ${count(readings, ({ status }) => status === "waiting")}）`,
    `- 正しい文字と比べたページ: ${checked.length}`,
    `- 読み間違い: ${checked.length === 0 ? "まだ比べていない" : `${mistakes}文字／${characters}文字（${characters === 0 ? "—" : `${(mistakes / characters * 100).toFixed(2)}%`}）`}`,
    `- 「〓」にした文字: ${sum(read, "unreadable")}`,
  ];
}

function costSection(trial, ledger) {
  const settled = (keys) => keys.map((key) => ledger.resultOf(key)).filter((result) => result?.costMicros !== undefined);
  const groups = [["言い換え", trial.questions.map(rewriteKey)], ["答え", trial.questions.map(answerKey)], ["スキャン", trial.scanGroups.map(({ key }) => key)]];
  const total = (results, key) => results.reduce((sum, result) => sum + (result[key] ?? 0), 0);
  const rows = groups.map(([label, keys]) => {
    const results = settled(keys);
    return row([label, results.length, total(results, "inputTokens"), total(results, "outputTokens"), yen(total(results, "costMicros"))]);
  });
  return [
    "## 費用",
    "",
    row(["呼び出し", "回", "入力トークン", "出力トークン", "額"]),
    row(["---", "---", "---", "---", "---"]),
    ...rows,
    "",
    `- 使った額: ${yen(ledger.spentMicros())}（上限${BUDGET_JPY}円。結果が分からない呼び出しは、上限の額で数えている）`,
    `- 使用量が返らず、上限の額で数えた呼び出し: ${count(settled(groups.flatMap(([, keys]) => keys)), ({ inputTokens }) => inputTokens === undefined)}回`,
    `- 結果が分からないままの呼び出し: ${ledger.pendingKeys().length}回`,
  ];
}

function inputSection(trial) {
  const bytes = trial.pages.reduce((total, { text }) => total + utf8Bytes(text), 0);
  return [
    "## 試した文書",
    "",
    `- 文書${trial.documentCount}つ、${trial.pages.length}ページ（長いページは約1,000文字ごとに分けた数）、${trial.pages.reduce((total, { text }) => total + text.length, 0)}文字`,
    `- 本番での渡し方: ${bytes <= WHOLE_GARDEN_MAX_BYTES ? "全部渡す量に収まる。この試しでは、探し方を見るために10ページだけ渡した" : "探して10ページ渡す"}`,
    ...(trial.pages.length < PASSED_PAGES * 3 ? [`- **ページが少ないので、当たりやすく出る。** でたらめに${PASSED_PAGES}ページ選んでも${Math.round(PASSED_PAGES / trial.pages.length * 100)}%は当たる`] : []),
  ];
}

export function renderSummary({ trial, ledger, reviews, readings, isFake }) {
  return [
    `# 園マニュアルAI の試しの結果${isFake ? "（偽の AI）" : ""}`,
    "",
    isFake
      ? "**偽の応答で道具の動きを確かめたもの。見つかる割合・答え・時間・費用は、本物の AI の結果ではない。**"
      : "文書・質問・答えの本文は、この表に入れていない。",
    "",
    ...[inputSection(trial), searchSection(reviews), answerSection(reviews), timeSection(trial, ledger), scanSection(readings), costSection(trial, ledger)].flatMap((section) => [...section, ""]),
  ].join("\n");
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text) => String(text).replaceAll(/[&<>"']/gu, (character) => ESCAPES[character]);

const REVIEW_STYLE = "body{font-family:sans-serif;line-height:1.7;max-width:64rem;margin:2rem auto;padding:0 1rem}article{border-top:1px solid #999;padding:1rem 0}blockquote{margin:.2rem 0 .8rem;padding-left:.8rem;border-left:3px solid #999;color:#444}.scan{display:grid;grid-template-columns:1fr 1fr;gap:1rem}img{max-width:100%;border:1px solid #999}pre{white-space:pre-wrap;font:inherit;margin:0}";

function reviewArticle({ question, words, answer, found }) {
  const sentences = answer.sentences.map(({ text, quote, source }) => `<p>${escapeHtml(text)}</p><blockquote>${escapeHtml(quote)}<br>${escapeHtml(source.document)} ${source.page}ページ</blockquote>`);
  const dropped = answer.dropped.map(({ text }) => `<li>${escapeHtml(text)}</li>`);
  const search = question.kind === "absent" ? "" : `<p>正しいページ: ${found.passed ? "渡した" : "渡せていない"}</p>`;
  return `<article><h2>${question.id} ${escapeHtml(question.question)}</h2><p>${KINDS[question.kind]}・${ANSWER_KINDS[answer.kind]}</p>${sentences.join("")}${dropped.length > 0 ? `<p>根拠が原文に無く、落とした文</p><ul>${dropped.join("")}</ul>` : ""}${search}<p>言い換え: ${words === null ? "なし" : escapeHtml(words.join("、"))}</p></article>`;
}

const scanArticle = ({ scan, text }) => `<article><h2>${escapeHtml(scan.name)}</h2><div class="scan"><img alt="スキャンした紙" src="data:image/png;base64,${scan.pngBase64}"><pre>${text === undefined ? "読み取れていない" : escapeHtml(text)}</pre></div></article>`;

export function renderReview({ reviews, readings, isFake }) {
  const title = `園マニュアルAI の試し：答えの確認${isFake ? "（偽の AI）" : ""}`;
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${title}</title><style>${REVIEW_STYLE}</style></head><body>
<h1>${title}</h1><p>園の文書と答えの本文が入っている。リポジトリやチャットに貼らない。</p>
${reviews.map(reviewArticle).join("\n")}
${readings.length > 0 ? `<h1>スキャンの読み取り</h1>${readings.map(scanArticle).join("\n")}` : ""}
</body></html>
`;
}
