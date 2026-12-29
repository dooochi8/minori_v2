import { largestCost, costMicros, imageTokens, outcomeOf } from "./claude.mjs";
import { ANSWER, REWRITE, SCAN, readWords } from "./prompts.mjs";
import { PAGE_CHARS, PASSED_PAGES, rankPages, searchTerms } from "./search.mjs";
import { TrialStop } from "./trial-error.mjs";

export const BUDGET_JPY = 30;
export const MICROS_PER_JPY = 1_000_000;
const EXPECTED = {
  tokensPerCharacter: 1.5,
  rewrite: { inputTokens: 600, outputTokens: 450 },
  answer: { inputTokens: 1_575, outputTokens: 1_400, tokensPerPageHeader: 40 },
  scannedPage: { inputTokens: 60, outputTokens: 3_000 },
};

export const rewriteKey = (question) => `rewrite:${question.id}`;
export const answerKey = (question) => `answer:${question.id}`;

export function expectedCost(trial, jpyPerUsd) {
  const { tokensPerCharacter, rewrite, answer, scannedPage } = EXPECTED;
  const averageCharacters = Math.min(PAGE_CHARS, trial.pages.reduce((total, { text }) => total + text.length, 0) / trial.pages.length);
  const pagesTokens = PASSED_PAGES * (averageCharacters * tokensPerCharacter + answer.tokensPerPageHeader);
  const cost = (inputTokens, outputTokens) => costMicros(jpyPerUsd, { inputTokens: Math.ceil(inputTokens), outputTokens, regionalRate: false });
  return {
    rewrites: trial.questions.length * cost(rewrite.inputTokens, rewrite.outputTokens),
    answers: trial.questions.length * cost(answer.inputTokens + pagesTokens, answer.outputTokens),
    scans: trial.scans.reduce((total, scan) => total + cost(imageTokens(scan) + scannedPage.inputTokens, scannedPage.outputTokens), 0),
  };
}

export function wordsOf(ledger, question) {
  const result = ledger.resultOf(rewriteKey(question));
  return result?.outcome === "succeeded" ? readWords(result.output) : null;
}

export const passedPages = (trial, question, words) => rankPages(trial.pages, searchTerms(question.question, words ?? [])).slice(0, PASSED_PAGES);

function callRecord({ result, elapsedMs }, boundMicros, jpyPerUsd) {
  const outcome = outcomeOf(result);
  const cost = result.usage === undefined ? (outcome === "rejected" ? 0 : boundMicros) : costMicros(jpyPerUsd, result.usage);
  return {
    outcome, costMicros: cost, elapsedMs,
    ...(result.usage === undefined ? {} : { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens }),
    ...(outcome === "succeeded" ? { output: result.output } : {}),
  };
}

async function callOnce({ ledger, caller, jpyPerUsd }, key, request) {
  if (ledger.resultOf(key) !== null) return;
  const boundMicros = largestCost(jpyPerUsd, request);
  ledger.start(key, boundMicros);
  const answered = await caller(key, request);
  const outcome = outcomeOf(answered.result);
  if (outcome === "unknown") throw new TrialStop("unknown", `${key} の結果が分からない（${answered.result.errorCode}）。料金がかかったかもしれないので、自動では呼び直さない`);
  ledger.settle(key, callRecord(answered, boundMicros, jpyPerUsd));
  if (outcome === "rejected") throw new TrialStop("rejected", `${key} を Claude が受け付けなかった（${answered.result.errorCode ?? answered.result.reason}）。料金はかからない見込み`);
}

function requestOf({ outputSchema, maxOutputTokens }, input, images = []) {
  return { input, images, outputSchema, maxOutputTokens };
}

export async function runTrial(trial, context) {
  const { ledger, onProgress } = context;
  const unresolved = ledger.pendingKeys();
  if (unresolved.length > 0) {
    throw new TrialStop("unknown", `前の実行で結果が分からなくなった呼び出しがある: ${unresolved.join("、")}。--unknown retry（もう一度呼ぶ。上限の額は使った分に数えたまま）か --unknown skip（失敗として飛ばす）を付けて実行する`);
  }
  const absentFirst = trial.questions.toSorted((left, right) => Number(right.kind === "absent") - Number(left.kind === "absent"));
  const calls = [
    ...trial.questions.map((question) => () => callOnce(context, rewriteKey(question), requestOf(REWRITE, REWRITE.render(question.question)))),
    ...trial.scanGroups.map(({ key, images }) => () => callOnce(context, key, requestOf(SCAN, SCAN.render(images.length), images))),
    ...absentFirst.map((question) => async () => {
      const pages = passedPages(trial, question, wordsOf(ledger, question));
      if (pages.length > 0) await callOnce(context, answerKey(question), requestOf(ANSWER, ANSWER.render(question.question, pages)));
    }),
  ];
  for (const [index, call] of calls.entries()) {
    await call();
    onProgress(index + 1, calls.length);
  }
}
