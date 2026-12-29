import { sha256Hex } from "../../sha256.mjs";
import { MODEL, costMicros, imageTokens, largestCost, outcomeOf } from "./claude.mjs";
import { ANSWER, REWRITE, SCAN, readWords } from "./prompts.mjs";
import { PAGE_CHARS, PASSED_PAGES, rankPages, searchTerms } from "./search.mjs";
import { TrialStop } from "./trial-error.mjs";

export const BUDGET_JPY = 30;
export const REWRITE_LIMIT_MS = 8_000;
const EXPECTED = {
  tokensPerCharacter: 1.5,
  rewrite: { inputTokens: 600, outputTokens: 450 },
  answer: { inputTokens: 1_575, outputTokens: 1_400, tokensPerPageHeader: 40 },
  scannedPage: { inputTokens: 60, outputTokens: 3_000 },
};

function callOf(name, { outputSchema, maxOutputTokens }, input, images = []) {
  const request = { input, images, outputSchema, maxOutputTokens };
  return { name, request, key: `${name}#${sha256Hex(JSON.stringify([MODEL, request])).slice(0, 16)}` };
}

export const rewriteCall = ({ id, question }) => callOf(`rewrite:${id}`, REWRITE, REWRITE.render(question));
export const answerCall = ({ id, question }, pages) => callOf(`answer:${id}`, ANSWER, ANSWER.render(question, pages));
export const scanCall = ({ name, images }) =>
  callOf(name, SCAN, SCAN.render(images.length), images.map(({ width, height, pngBase64 }) => ({ width, height, pngBase64 })));

export function readRewrite(ledger, question) {
  const result = ledger.resultOf(rewriteCall(question).key);
  if (result === null) return null;
  const words = result.outcome === "succeeded" ? readWords(result.output) : null;
  const isInTime = result.elapsedMs <= REWRITE_LIMIT_MS;
  return { words: isInTime ? words : null, lateWords: isInTime ? null : words };
}

export const rankWith = (trial, question, words) => rankPages(trial.pages, searchTerms(question.question, words ?? []));
export const passedPages = (trial, question, { words }) => rankWith(trial, question, words).slice(0, PASSED_PAGES);

function needsAnswer(trial, ledger, question) {
  const rewrite = readRewrite(ledger, question);
  if (rewrite === null) return true;
  const pages = passedPages(trial, question, rewrite);
  return pages.length > 0 && ledger.resultOf(answerCall(question, pages).key) === null;
}

export function remainingCalls(trial, ledger) {
  return {
    rewrites: trial.questions.filter((question) => readRewrite(ledger, question) === null),
    answers: trial.questions.filter((question) => needsAnswer(trial, ledger, question)),
    scanGroups: trial.scanGroups.filter((group) => ledger.resultOf(scanCall(group).key) === null),
  };
}

export function expectedCost(trial, { rewrites, answers, scanGroups }, jpyPerUsd) {
  const { tokensPerCharacter, rewrite, answer, scannedPage } = EXPECTED;
  const averageCharacters = Math.min(PAGE_CHARS, trial.pages.reduce((total, { text }) => total + text.length, 0) / trial.pages.length);
  const pagesTokens = PASSED_PAGES * (averageCharacters * tokensPerCharacter + answer.tokensPerPageHeader);
  const cost = (inputTokens, outputTokens) => costMicros(jpyPerUsd, { inputTokens: Math.ceil(inputTokens), outputTokens, regionalRate: false });
  return {
    rewrites: rewrites.length * cost(rewrite.inputTokens, rewrite.outputTokens),
    answers: answers.length * cost(answer.inputTokens + pagesTokens, answer.outputTokens),
    scans: scanGroups.flatMap(({ images }) => images).reduce((total, scan) => total + cost(imageTokens(scan) + scannedPage.inputTokens, scannedPage.outputTokens), 0),
  };
}

const reasonOf = (result) => result.errorCode ?? result.refusalCode ?? result.reason;

function chargedMicros(outcome, usage, boundMicros, jpyPerUsd) {
  if (usage !== undefined) return costMicros(jpyPerUsd, usage);
  return outcome === "rejected" ? 0 : boundMicros;
}

class CallRejected extends TrialStop {
  constructor(name, reason) {
    super(`${name} を Claude が受け付けなかった（${reason}）。料金はかからない見込み`);
    this.isAboutRequest = reason === "invalid_request";
  }
}

async function callOnce({ ledger, caller, jpyPerUsd }, call) {
  const { name, key, request } = call;
  if (ledger.resultOf(key) !== null) return;
  const boundMicros = largestCost(jpyPerUsd, request);
  ledger.start(key, boundMicros);
  const { result, elapsedMs } = await caller(call);
  const outcome = outcomeOf(result);
  if (outcome === "unknown") {
    ledger.lose(key, { reason: reasonOf(result), elapsedMs });
    throw new TrialStop(`${name} の結果が分からない（${reasonOf(result)}）。料金がかかったかもしれないので、自動では呼び直さない`);
  }
  const { usage } = result;
  ledger.settle(key, {
    outcome, elapsedMs, costMicros: chargedMicros(outcome, usage, boundMicros, jpyPerUsd),
    ...(usage === undefined ? {} : { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }),
    ...(outcome === "succeeded" ? { output: result.output } : { reason: reasonOf(result) }),
  });
  if (outcome === "rejected") throw new CallRejected(name, reasonOf(result));
}

export async function runTrial(trial, context) {
  const { ledger, onProgress } = context;
  const unresolved = ledger.unresolvedKeys();
  if (unresolved.length > 0) {
    throw new TrialStop(`前の実行で結果が分からなくなった呼び出しがある: ${unresolved.map((key) => key.split("#")[0]).join("、")}。--unknown retry（もう一度呼ぶ）か --unknown skip（失敗として飛ばす）を付けて実行する。どちらも、その1回分は上限の額で使った分に数える`);
  }
  const absentFirst = trial.questions.toSorted((left, right) => Number(right.kind === "absent") - Number(left.kind === "absent"));
  const refusedScans = [];
  const steps = [
    ...trial.questions.map((question) => () => callOnce(context, rewriteCall(question))),
    ...trial.scanGroups.map((group) => async () => {
      try {
        await callOnce(context, scanCall(group));
      } catch (error) {
        if (!(error instanceof CallRejected && error.isAboutRequest)) throw error;
        refusedScans.push(group.name);
      }
    }),
    ...absentFirst.map((question) => async () => {
      const pages = passedPages(trial, question, readRewrite(ledger, question));
      if (pages.length > 0) await callOnce(context, answerCall(question, pages));
    }),
  ];
  for (const [index, step] of steps.entries()) {
    await step();
    onProgress(index + 1, steps.length);
  }
  if (refusedScans.length > 0) throw new TrialStop(`Claude が断ったスキャンがある: ${refusedScans.join("、")}（invalid_request）。料金はかからない見込み。質問の分は終わった`);
}
