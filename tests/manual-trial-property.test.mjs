import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import fc from "fast-check";

import { openLedger } from "../scripts/core6-eval/manual-trial/ledger.mjs";
import { remainingCalls, runTrial } from "../scripts/core6-eval/manual-trial/run.mjs";
import { TrialStop } from "../scripts/core6-eval/manual-trial/trial-error.mjs";
import { rankPages, searchTerms, splitPages, withoutSpaces } from "../scripts/core6-eval/manual-trial/search.mjs";
import { claudeMaxTokens } from "../apps/api/dist/domain/ai/claude-models.js";
import { costMicros } from "../scripts/core6-eval/manual-trial/claude.mjs";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const JPY_PER_USD = 150;
const questionsAbout = (first) => [{ id: "q01", kind: "written", question: first, evidence: [] }, { id: "q02", kind: "absent", question: "与薬", evidence: [] }];
const TRIALS = ["発熱", "発熱の対応"].map((first) => ({ pages: splitPages("園", "発熱の対応\f与薬の手順"), questions: questionsAbout(first), scanGroups: [] }));

class Crash extends Error {}

const unknown = (errorCode) => ({ kind: "acceptance_unknown", errorCode });
const rejected = (errorCode) => ({ kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request" });
const EVENTS = {
  succeeded: { isCharged: true, isFinal: true, reply: (usage) => ({ kind: "succeeded", output: '{"words":["検温"]}', delivery: "complete", usage }) },
  withoutUsage: { isCharged: true, isFinal: true, reply: () => ({ kind: "succeeded", output: "{}", delivery: "complete" }) },
  refused: { isCharged: true, isFinal: true, reply: (usage) => ({ kind: "refused", refusalCode: "provider_refusal", usage }) },
  busy: { isCharged: false, isFinal: false, reply: () => rejected("quota_exhausted") },
  badRequest: { isCharged: false, isFinal: false, reply: () => rejected("invalid_request") },
  timeoutAfterCharge: { isCharged: true, isFinal: false, isUnknown: true, reply: () => unknown("provider_timeout") },
  crashBeforeSend: { isCharged: false, isFinal: false, isUnknown: true, reply: () => { throw new Crash(); } },
  crashAfterCharge: { isCharged: true, isFinal: false, isUnknown: true, reply: () => { throw new Crash(); } },
};
const event = fc.record({ name: fc.constantFrom(...Object.keys(EVENTS)), share: fc.double({ min: 0, max: 1, noNaN: true }) });
const execution = fc.record({
  trial: fc.constantFrom(...TRIALS), decision: fc.constantFrom("retried", "skipped"), torn: fc.constantFrom("", "{", '{"type":"settled","key":"rewrite:q01"'),
});

async function endOf(running) {
  try {
    await running;
    return "finished";
  } catch (error) {
    if (error instanceof Crash || error instanceof TrialStop) return "stopped";
    throw error;
  }
}

function claudeThatFails(events, budgetMicros) {
  const upcoming = [...events];
  const settled = new Set();
  const undecided = new Set();
  let charged = 0;
  const caller = async ({ key, request }) => {
    assert.equal(settled.has(key), false, `済んだ ${key} をもう一度呼んだ`);
    assert.equal(undecided.size, 0, "迷っている呼び出しがあるのに先へ進んだ");
    const { name, share } = upcoming.shift() ?? { name: "succeeded", share: 0 };
    const { isCharged, isFinal, isUnknown, reply } = EVENTS[name];
    const usage = { inputTokens: 100, outputTokens: Math.round(claudeMaxTokens(request.maxOutputTokens) * share), regionalRate: false };
    if (isCharged) charged += costMicros(JPY_PER_USD, usage);
    assert.ok(charged <= budgetMicros, `${charged} が予算 ${budgetMicros} を超えた`);
    if (isUnknown) undecided.add(key);
    if (isFinal) settled.add(key);
    return { result: reply(usage), elapsedMs: 1 };
  };
  return { caller, settled, undecided, charged: () => charged };
}

test("どこで落ちても、途中で質問を変えても、予算を超えて使わず、済んだ呼び出しと迷っている呼び出しを勝手に呼び直さない", async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(event, { maxLength: 24 }), fc.array(execution, { minLength: 1, maxLength: 12 }), fc.integer({ min: 0, max: 3_000_000 }),
    async (events, executions, budgetMicros) => {
      const directory = mkdtempSync(path.join(os.tmpdir(), "manual-trial-fuzz-"));
      const file = path.join(directory, "ledger.jsonl");
      const claude = claudeThatFails(events, budgetMicros);
      try {
        for (const { trial, decision, torn } of executions) {
          const ledger = openLedger({ file, budgetMicros });
          assert.ok(ledger.spentMicros() >= claude.charged(), "台帳の額が、実際にかかった額より少ない");
          assert.deepEqual(new Set(ledger.unresolvedKeys()), claude.undecided);
          for (const key of claude.settled) assert.notEqual(ledger.resultOf(key), null, `${key} の結果を失った`);
          const end = await endOf(runTrial(trial, { ledger, caller: claude.caller, jpyPerUsd: JPY_PER_USD, onProgress: () => {} }));
          const { rewrites, answers } = remainingCalls(trial, ledger);
          assert.equal(end === "finished", rewrites.length + answers.length === 0);
          ledger.decideUnresolved(decision);
          if (decision === "skipped") for (const key of claude.undecided) claude.settled.add(key);
          claude.undecided.clear();
          assert.ok(ledger.spentMicros() >= claude.charged() && ledger.spentMicros() <= budgetMicros);
          appendFileSync(file, torn);
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  ), fuzzOptions({ numRuns: 100 }));
});

const manualText = fc.array(fc.constantFrom("発熱", "園児", "。", "\n", "\f", " ", "😀", "ＡＥＤ", "が", "ー", "\r\n", "長".repeat(700)), { maxLength: 40 }).map((parts) => parts.join(""));

test("どんな文書でも、分けたページをつなぐと元の文字に戻り、探した結果は重ならない", () => {
  fc.assert(fc.property(manualText, fc.string({ unit: "grapheme", maxLength: 30 }), (text, question) => {
    const pages = splitPages("園", text);
    assert.equal(withoutSpaces(pages.map((page) => page.text).join("")), withoutSpaces(text));
    assert.ok(pages.every((page) => page.text.length > 0 && page.text.length <= 1_000 && page.text.isWellFormed()));
    const ranked = rankPages(pages, searchTerms(question));
    assert.equal(new Set(ranked).size, ranked.length);
    assert.ok(ranked.every((page) => pages.includes(page)));
  }), fuzzOptions({ numRuns: 200 }));
});
