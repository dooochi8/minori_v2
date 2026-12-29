import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import fc from "fast-check";

import { CallLedger } from "../scripts/core6-eval/manual-trial/ledger.mjs";
import { runTrial } from "../scripts/core6-eval/manual-trial/run.mjs";
import { TrialStop } from "../scripts/core6-eval/manual-trial/trial-error.mjs";
import { rankPages, searchTerms, splitPages, withoutSpaces } from "../scripts/core6-eval/manual-trial/search.mjs";
import { costMicros } from "../scripts/core6-eval/manual-trial/claude.mjs";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const JPY_PER_USD = 150;
const LARGEST_OUTPUT = 4_396;
const TRIAL = {
  pages: splitPages("園", "発熱の対応\f与薬の手順"),
  questions: [{ id: "q01", kind: "written", question: "発熱", evidence: [] }, { id: "q02", kind: "absent", question: "与薬", evidence: [] }],
  scanGroups: [],
};
const KEYS = ["rewrite:q01", "rewrite:q02", "answer:q01", "answer:q02"];

class Crash extends Error {}

const usageOf = (share) => ({ inputTokens: 100, outputTokens: Math.round(LARGEST_OUTPUT * share), regionalRate: false });
const EVENTS = {
  succeeded: (usage) => ({ charged: usage, result: { kind: "succeeded", output: '{"words":["検温"]}', delivery: "complete", usage } }),
  withoutUsage: (usage) => ({ charged: usage, result: { kind: "succeeded", output: "{}", delivery: "complete" } }),
  refused: (usage) => ({ charged: usage, result: { kind: "refused", refusalCode: "provider_refusal", usage } }),
  rejected: () => ({ charged: null, result: { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" } }),
  lostAfterCharge: (usage) => ({ charged: usage, result: { kind: "acceptance_unknown", errorCode: "provider_timeout" } }),
  crashBeforeSend: () => ({ charged: null, result: null }),
  crashAfterCharge: (usage) => ({ charged: usage, result: null }),
};
const event = fc.record({ name: fc.constantFrom(...Object.keys(EVENTS)), share: fc.double({ min: 0, max: 1, noNaN: true }) });
const restart = fc.record({ decision: fc.constantFrom("retried", "skipped"), torn: fc.constantFrom("", "{", '{"type":"settled","key":"rewrite:q01"') });

test("どこで落ちても、予算を超えて使わず、済んだ呼び出しと迷っている呼び出しを勝手に呼び直さない", async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(event, { maxLength: 24 }), fc.array(restart, { minLength: 1, maxLength: 12 }), fc.integer({ min: 0, max: 3_000_000 }),
    async (events, restarts, budgetMicros) => {
      const directory = mkdtempSync(path.join(os.tmpdir(), "manual-trial-fuzz-"));
      const file = path.join(directory, "ledger.jsonl");
      const upcoming = [...events];
      const settled = new Set();
      const undecided = new Set();
      let charged = 0;
      const caller = async (key) => {
        assert.equal(settled.has(key), false, `済んだ ${key} をもう一度呼んだ`);
        assert.equal(undecided.has(key), false, `迷っている ${key} を勝手に呼び直した`);
        const { name, share } = upcoming.shift() ?? { name: "succeeded", share: 0 };
        const { charged: usage, result } = EVENTS[name](usageOf(share));
        if (usage !== null) charged += costMicros(JPY_PER_USD, usage);
        assert.ok(charged <= budgetMicros, `${charged} が予算 ${budgetMicros} を超えた`);
        if (result === null || result.kind === "acceptance_unknown") undecided.add(key);
        else if (name !== "rejected") settled.add(key);
        if (result === null) throw new Crash();
        return { result, elapsedMs: 1 };
      };
      try {
        for (const { decision, torn } of restarts) {
          const ledger = new CallLedger({ file, budgetMicros });
          ledger.open("a");
          assert.ok(ledger.spentMicros() >= charged, "台帳の額が、実際にかかった額より少ない");
          assert.deepEqual(new Set(ledger.pendingKeys()), undecided);
          for (const key of settled) assert.notEqual(ledger.resultOf(key), null, `${key} の結果を失った`);
          await assert.rejects(async () => {
            await runTrial(TRIAL, { ledger, caller, jpyPerUsd: JPY_PER_USD, onProgress: () => {} });
            assert.deepEqual(KEYS.filter((key) => ledger.resultOf(key) === null), []);
            throw new Crash();
          }, (error) => error instanceof Crash || error instanceof TrialStop);
          ledger.decidePending(decision);
          if (decision === "skipped") for (const key of undecided) settled.add(key);
          undecided.clear();
          assert.ok(ledger.spentMicros() >= charged && ledger.spentMicros() <= budgetMicros);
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
