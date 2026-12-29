import { markdownRow } from "../../markdown-table.mjs";
import { formatYen } from "./claude.mjs";
import { KINDS, SCANS_PER_CALL } from "./inputs.mjs";
import { readAnswer, renderPages } from "./prompts.mjs";
import { BUDGET_JPY, REWRITE_LIMIT_MS, answerCall, passedPages, rankWith, readRewrite, remainingCalls, rewriteCall, scanCall } from "./run.mjs";
import { PAGE_CHARS, PASSED_PAGES, WHOLE_GARDEN_MAX_BYTES, WIDER_PAGES, foundWithin, holdsEvidence, utf8Bytes } from "./search.mjs";

const NEEDED_FOUND = 27;
const QUESTION_LIMIT_MS = 30_000;
const SCAN_LIMIT_MS = 100_000;
const NARROWER_PAGES = 6;
const FEWEST_TELLING_PAGES = PASSED_PAGES * 3;
const isAbsent = ({ question }) => question.kind === "absent";
const NO_SENTENCES = { sentences: [], dropped: [] };

function answerOf(trial, ledger, question, rewrite) {
  if (rewrite === null) return { kind: "waiting", ...NO_SENTENCES };
  const pages = passedPages(trial, question, rewrite);
  if (pages.length === 0) return { kind: "not_found", isWithoutPages: true, ...NO_SENTENCES };
  const result = ledger.resultOf(answerCall(question, pages).key);
  if (result === null) return { kind: "waiting", ...NO_SENTENCES };
  const answer = result.outcome === "succeeded" ? readAnswer(result.output, pages) : null;
  if (answer === null) return { kind: "failed", ...NO_SENTENCES };
  return { ...answer, sentences: answer.sentences.map((sentence) => ({ ...sentence, source: pages[sentence.page - 1] })) };
}

function searchedWith(trial, question, { words, lateWords }) {
  const isFound = (usedWords, count) => foundWithin(rankWith(trial, question, usedWords), question.evidence, count);
  return {
    passed: isFound(words, PASSED_PAGES),
    wider: isFound(words, WIDER_PAGES),
    narrower: isFound(words, NARROWER_PAGES),
    withLateWords: isFound(words ?? lateWords, PASSED_PAGES),
    withoutWords: isFound(null, PASSED_PAGES),
  };
}

export function reviewQuestions(trial, ledger) {
  return trial.questions.map((question) => {
    const rewrite = readRewrite(ledger, question);
    const answer = answerOf(trial, ledger, question, rewrite);
    return {
      question, rewrite, answer,
      found: rewrite === null ? null : searchedWith(trial, question, rewrite),
      citesEvidence: answer.sentences.some(({ source }) => holdsEvidence(source, question.evidence)),
    };
  });
}

const count = (items, predicate) => items.filter(predicate).length;
const sum = (items, key) => items.reduce((total, item) => total + (item[key] ?? 0), 0);
const seconds = (milliseconds) => `${(milliseconds / 1_000).toFixed(1)}秒`;
const idsOf = (reviews) => (reviews.length === 0 ? "なし" : reviews.map(({ question }) => question.id).join("、"));

function table(headings, rows) {
  return [markdownRow(headings), markdownRow(headings.map(() => "---")), ...rows.map(markdownRow)];
}

function tally(reasons) {
  if (reasons.length === 0) return "なし";
  return Object.entries(Object.groupBy(reasons, (reason) => reason)).map(([reason, same]) => `${reason} ${same.length}回`).join("、");
}

const SEARCHES = {
  passed: `**本番どおり（${PASSED_PAGES}ページ）**`,
  wider: `${WIDER_PAGES}ページ渡す`,
  narrower: `${NARROWER_PAGES}ページ渡す`,
  withLateWords: `${REWRITE_LIMIT_MS / 1_000}秒を超えた言い換えも使う`,
  withoutWords: "言い換えなし",
};

function verdict(answerable) {
  const waiting = count(answerable, ({ found }) => found === null);
  if (waiting > 0) return `まだ判定できない（残り${waiting}問）`;
  const passed = count(answerable, ({ found }) => found.passed);
  return `${passed >= NEEDED_FOUND ? "届いた" : "届いていない"}（${passed}問）`;
}

function searchSection(reviews) {
  const answerable = reviews.filter((review) => !isAbsent(review));
  const cells = (group) => [group.length, ...Object.keys(SEARCHES).map((search) => count(group, ({ found }) => found?.[search] === true)), count(group, ({ found }) => found === null)];
  const kinds = Object.entries(KINDS).filter(([kind]) => kind !== "absent");
  return [
    "## 正しいページが見つかった数",
    "",
    ...table(["質問", "問", ...Object.values(SEARCHES), "まだ"], [
      ...kinds.map(([kind, label]) => [label, ...cells(answerable.filter(({ question }) => question.kind === kind))]),
      ["**合計**", ...cells(answerable)],
    ]),
    "",
    `- 合格線（${answerable.length}問中${NEEDED_FOUND}問。本番どおりの列）: ${verdict(answerable)}`,
    `- 本番どおりで見つからなかった質問: ${idsOf(answerable.filter(({ found }) => found?.passed === false))}`,
    `- ${REWRITE_LIMIT_MS / 1_000}秒を超えたので、本番と同じく言い換えを使わなかった質問: ${idsOf(reviews.filter(({ rewrite }) => (rewrite?.lateWords ?? null) !== null))}`,
    `- 言い換えに失敗した質問: ${idsOf(reviews.filter(({ rewrite }) => rewrite !== null && rewrite.words === null && rewrite.lateWords === null))}`,
  ];
}

const ANSWER_KINDS = { answered: "答えた", not_found: "見つかりませんでした", missing_citation: "根拠なしで失敗", failed: "失敗", waiting: "まだ" };

function answerSection(reviews) {
  const answerable = reviews.filter((review) => !isAbsent(review));
  const absent = reviews.filter(isAbsent);
  const isKind = (kind) => ({ answer }) => answer.kind === kind;
  const cells = (group) => Object.keys(ANSWER_KINDS).map((kind) => count(group, isKind(kind)));
  return [
    "## 答え",
    "",
    ...table(["質問", ...Object.values(ANSWER_KINDS)], [["文書にある", ...cells(answerable)], ["文書に無い", ...cells(absent)]]),
    "",
    `- 文書に無い質問で「見つかりませんでした」: ${count(absent, isKind("not_found"))}／${absent.length}（合格は全部）。ならなかった質問: ${idsOf(absent.filter(({ answer }) => answer.kind !== "not_found" && answer.kind !== "waiting"))}`,
    `- 正しいページを引用した答え: ${count(answerable, ({ citesEvidence }) => citesEvidence)}問`,
    `- 正しいページを渡したのに「見つかりませんでした」になった質問: ${idsOf(answerable.filter(({ found, answer }) => found?.passed === true && answer.kind === "not_found"))}`,
    `- 合うページが1つも無く、AI に聞かずに「見つかりませんでした」にした質問: ${idsOf(reviews.filter(({ answer }) => answer.isWithoutPages === true))}`,
    `- 根拠が原文に無く、落とした文: ${reviews.reduce((total, { answer }) => total + answer.dropped.length, 0)}文`,
  ];
}

function timeRow(label, values, limitMs) {
  if (values.length === 0) return [label, 0, "—", "—", "—"];
  const sorted = values.toSorted((left, right) => left - right);
  const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
  return [label, sorted.length, seconds(median), seconds(sorted.at(-1)), limitMs === null ? "—" : `${count(sorted, (value) => value > limitMs)}回（${limitMs / 1_000}秒）`];
}

const isMeasured = (result) => result?.elapsedMs !== undefined;

function timeSection({ rewrites, answers, scans }, losses) {
  const measured = (results) => results.filter(isMeasured).map(({ elapsedMs }) => elapsedMs);
  const both = rewrites.flatMap((rewrite, index) => (isMeasured(rewrite) && isMeasured(answers[index]) ? [Math.min(rewrite.elapsedMs, REWRITE_LIMIT_MS) + answers[index].elapsedMs] : []));
  return [
    "## かかった時間",
    "",
    ...table(["呼び出し", "回", "中央値", "最大", "目安を超えた数"], [
      timeRow("言い換え", measured(rewrites), REWRITE_LIMIT_MS),
      timeRow("答え", measured(answers), null),
      timeRow(`言い換え（${REWRITE_LIMIT_MS / 1_000}秒で打ち切り）と答えの合計`, both, QUESTION_LIMIT_MS),
      timeRow(`スキャン（${SCANS_PER_CALL}ページずつ）`, measured(scans), SCAN_LIMIT_MS),
    ]),
    "",
    `- 結果が分からなかった呼び出し（上の表に入らない）: ${tally(losses.map(({ reason }) => reason))}`,
  ];
}

function scanSection(readings) {
  const checked = readings.filter(({ status }) => status === "checked");
  const read = readings.filter(({ text }) => text !== undefined);
  const mistakes = sum(checked, "mistakes");
  const characters = sum(checked, "characters");
  return [
    "## スキャンの読み取り",
    "",
    `- 読み取れたページ: ${read.length}／${readings.length}（失敗${count(readings, ({ status }) => status === "failed")}、まだ${count(readings, ({ status }) => status === "waiting")}）`,
    `- 正しい文字と比べたページ: ${checked.length}`,
    `- 読み間違い: ${checked.length === 0 ? "まだ比べていない" : `${mistakes}文字／${characters}文字（${(mistakes / characters * 100).toFixed(2)}%）`}`,
    `- 「〓」にした文字: ${sum(read, "unreadable")}`,
  ];
}

function costSection({ rewrites, answers, scans }, spentMicros) {
  const present = (results) => results.filter((result) => result !== null);
  const all = present([...rewrites, ...answers, ...scans]);
  const costRow = (label, results) => [label, results.length, sum(results, "inputTokens"), sum(results, "outputTokens"), formatYen(sum(results, "costMicros"))];
  return [
    "## 費用",
    "",
    ...table(["呼び出し", "回", "入力トークン", "出力トークン", "額"], [
      costRow("言い換え", present(rewrites)), costRow("答え", present(answers)), costRow("スキャン", present(scans)),
      ["結果が分からなかった分と、中身を変える前の分", "—", "—", "—", formatYen(spentMicros - sum(all, "costMicros"))],
      ["**合計**", "—", "—", "—", `**${formatYen(spentMicros)}**（上限${BUDGET_JPY}円）`],
    ]),
    "",
    `- 使用量が返らず、上限の額で数えた呼び出し: ${count(all, ({ costMicros, inputTokens }) => costMicros !== undefined && inputTokens === undefined)}回`,
    `- 失敗した呼び出しの理由: ${tally(all.filter(({ outcome }) => outcome !== "succeeded").map(({ reason }) => reason))}`,
  ];
}

function inputSection(trial) {
  const isSmall = utf8Bytes(renderPages(trial.pages)) <= WHOLE_GARDEN_MAX_BYTES;
  const odds = Math.round(PASSED_PAGES / trial.pages.length * 100);
  return [
    "## 試した文書",
    "",
    `- 文書${trial.documentCount}つ、${trial.pages.length}ページ（長いページは約${PAGE_CHARS}文字ごとに分けた数）、${trial.pages.reduce((total, { text }) => total + text.length, 0)}文字`,
    `- 本番での渡し方: ${isSmall ? `全部渡す量に収まる。この試しでは、探し方を見るために最大${PASSED_PAGES}ページだけ渡した` : `探して最大${PASSED_PAGES}ページ渡す`}`,
    ...(trial.pages.length < FEWEST_TELLING_PAGES ? [`- **ページが少ないので、当たりやすく出る。** でたらめに${PASSED_PAGES}ページ選んでも${odds}%は当たる`] : []),
  ];
}

function progressNote(trial, ledger) {
  const { rewrites, answers, scanGroups } = remainingCalls(trial, ledger);
  if (rewrites.length + answers.length + scanGroups.length === 0) return [];
  return [`**途中の結果。** 残りは、言い換え${rewrites.length}回、答え${answers.length}回、スキャン${scanGroups.length}回。`, ""];
}

export function renderSummary({ trial, ledger, reviews, readings, isFake }) {
  const results = {
    rewrites: trial.questions.map((question) => ledger.resultOf(rewriteCall(question).key)),
    answers: reviews.map(({ question, rewrite }) => (rewrite === null ? null : ledger.resultOf(answerCall(question, passedPages(trial, question, rewrite)).key))),
    scans: trial.scanGroups.map((group) => ledger.resultOf(scanCall(group).key)),
  };
  const sections = [inputSection(trial), searchSection(reviews), answerSection(reviews), timeSection(results, ledger.losses()), scanSection(readings), costSection(results, ledger.spentMicros())];
  return [
    `# 園マニュアルAI の試しの結果${isFake ? "（偽の AI）" : ""}`,
    "",
    isFake
      ? "**偽の応答で道具の動きを確かめたもの。見つかる割合・答え・時間・費用は、本物の AI の結果ではない。**"
      : "文書・質問・答えの本文は、この表に入れていない。",
    "",
    ...progressNote(trial, ledger),
    ...sections.flatMap((section) => [...section, ""]),
  ].join("\n");
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text) => String(text).replaceAll(/[&<>"']/gu, (character) => ESCAPES[character]);

const REVIEW_STYLE = "body{font-family:sans-serif;line-height:1.7;max-width:64rem;margin:2rem auto;padding:0 1rem}article{border-top:1px solid #999;padding:1rem 0}blockquote{margin:.2rem 0 .8rem;padding-left:.8rem;border-left:3px solid #999;color:#444}.scan{display:grid;grid-template-columns:1fr 1fr;gap:1rem}img{max-width:100%;border:1px solid #999}pre{white-space:pre-wrap;font:inherit;margin:0}";
const PASSED_LABELS = new Map([[true, "渡した"], [false, "渡せていない"], [undefined, "まだ"]]);

const sentenceHtml = ({ text, quote }, place) => `<p>${escapeHtml(text)}</p><blockquote>${escapeHtml(quote)}<br>${escapeHtml(place)}</blockquote>`;

function reviewArticle({ question, rewrite, answer, found }) {
  const sentences = answer.sentences.map((sentence) => sentenceHtml(sentence, `${sentence.source.document} ${sentence.source.page}ページ`));
  const dropped = answer.dropped.map((sentence) => sentenceHtml(sentence, "この抜き書きが、示されたページの原文に無い"));
  const words = rewrite?.words ?? rewrite?.lateWords ?? null;
  return [
    `<article><h2>${question.id} ${escapeHtml(question.question)}</h2><p>${KINDS[question.kind]}・${ANSWER_KINDS[answer.kind]}</p>`,
    ...sentences,
    ...(dropped.length > 0 ? ["<h3>落とした文</h3>", ...dropped] : []),
    ...(question.kind === "absent" ? [] : [`<p>正しいページ: ${PASSED_LABELS.get(found?.passed)}</p>`]),
    `<p>言い換え: ${words === null ? "なし" : escapeHtml(words.join("、"))}</p></article>`,
  ].join("");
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
