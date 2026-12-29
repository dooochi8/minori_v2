#!/usr/bin/env node
import { parseArgs } from "node:util";
import { JPY_MICROS_PER_YEN } from "../../../packages/contracts/dist/index.js";
import { CliInputError } from "../../cli-input.mjs";
import { createClaudeCaller, formatYen } from "./claude.mjs";
import { createFakeClaude } from "./fake.mjs";
import { loadTrial } from "./inputs.mjs";
import { openLedger } from "./ledger.mjs";
import { assertHasRun, lockResults, openResults, writeResults } from "./results.mjs";
import { BUDGET_JPY, expectedCost, remainingCalls, runTrial } from "./run.mjs";
import { writeSample } from "./sample.mjs";
import { TrialError, TrialStop } from "./trial-error.mjs";

const USAGE = `使い方:
  node scripts/core6-eval/manual-trial/cli.mjs sample <新しいディレクトリ>
  node scripts/core6-eval/manual-trial/cli.mjs check <試しのディレクトリ> [--jpy-per-usd 150]
  node scripts/core6-eval/manual-trial/cli.mjs run <試しのディレクトリ> --fake [--jpy-per-usd 150] [--unknown retry|skip]
  node scripts/core6-eval/manual-trial/cli.mjs run <試しのディレクトリ> --real --jpy-per-usd <今日の1ドルの円> [--unknown retry|skip]
  node scripts/core6-eval/manual-trial/cli.mjs report <試しのディレクトリ> --fake|--real
--real は本物の Claude を呼び、料金がかかる（上限${BUDGET_JPY}円）。キーは環境変数 ANTHROPIC_API_KEY から読む。`;
const BUDGET_MICROS = BUDGET_JPY * JPY_MICROS_PER_YEN;
const UNKNOWN_DECISIONS = { retry: "retried", skip: "skipped" };
const JPY_PER_USD = { default: "150", min: 100, max: 250 };
const COMMAND_OPTIONS = { sample: [], check: ["jpy-per-usd"], run: ["fake", "real", "jpy-per-usd", "unknown"], report: ["fake", "real"] };
const HEADER_SAFE = /^[\x21-\x7E]+$/u;
const PROGRESS_EVERY = 10;
const STOPPED_EXIT = 3;

function parseOptions(argv) {
  try {
    return parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: { fake: { type: "boolean" }, real: { type: "boolean" }, unknown: { type: "string" }, "jpy-per-usd": { type: "string" } },
    });
  } catch (error) {
    throw new TrialError(`${error.message}\n${USAGE}`);
  }
}

function parseCommand(argv) {
  const { values, positionals: [command, directory, ...rest] } = parseOptions(argv);
  if (!Object.hasOwn(COMMAND_OPTIONS, command ?? "") || directory === undefined || rest.length > 0) throw new TrialError(USAGE);
  const allowed = COMMAND_OPTIONS[command];
  const extra = Object.keys(values).find((name) => !allowed.includes(name));
  if (extra !== undefined) throw new TrialError(`${command} に --${extra} は付けられない\n${USAGE}`);
  if (allowed.includes("real") && (values.fake === true) === (values.real === true)) throw new TrialError(`--fake か --real のどちらか1つを付ける\n${USAGE}`);
  if (command === "run" && values.real === true && values["jpy-per-usd"] === undefined) throw new TrialError("--real では、上限の円を正しく数えるために --jpy-per-usd に今日の1ドルの円を付ける");
  const jpyPerUsd = Number(values["jpy-per-usd"] ?? JPY_PER_USD.default);
  if (!Number.isInteger(jpyPerUsd) || jpyPerUsd < JPY_PER_USD.min || jpyPerUsd > JPY_PER_USD.max) throw new TrialError(`--jpy-per-usd は${JPY_PER_USD.min}〜${JPY_PER_USD.max}の整数にする`);
  if (values.unknown !== undefined && !Object.hasOwn(UNKNOWN_DECISIONS, values.unknown)) throw new TrialError("--unknown は retry か skip にする");
  return { command, directory, jpyPerUsd, isFake: values.fake === true, unknown: values.unknown };
}

function apiKeyFor({ isFake }) {
  if (isFake) return "fake-key";
  if (process.env.CI) throw new TrialError("CI では本物の Claude を呼ばない");
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new TrialError("環境変数 ANTHROPIC_API_KEY が無い");
  if (!HEADER_SAFE.test(key)) throw new TrialError("環境変数 ANTHROPIC_API_KEY に、キーに使えない文字がある。全角の文字や改行が混ざっていないか確かめる");
  return key;
}

function assertAffordable(trial, ledger, jpyPerUsd) {
  const remaining = remainingCalls(trial, ledger);
  const { rewrites, answers, scans } = expectedCost(trial, remaining, jpyPerUsd);
  const spent = ledger.spentMicros();
  const total = spent + rewrites + answers + scans;
  const scanned = remaining.scanGroups.reduce((count, { images }) => count + images.length, 0);
  console.log(`見積もり: これから約${formatYen(total - spent)}（言い換え${remaining.rewrites.length}回 ${formatYen(rewrites)}、答え${remaining.answers.length}回 ${formatYen(answers)}、スキャン${scanned}ページ ${formatYen(scans)}。1ドル${jpyPerUsd}円）、使った額 ${formatYen(spent)}、上限${BUDGET_JPY}円`);
  if (total > BUDGET_MICROS) throw new TrialError("使った額と見積もりの合計が上限を超えるので始めない");
}

const NOTHING_CALLED = { resultOf: () => null, spentMicros: () => 0 };

async function withLedger(trial, isFake, work) {
  const results = openResults(trial, isFake);
  const unlock = lockResults(results);
  try {
    const ledger = openLedger({ file: results.ledgerFile, budgetMicros: BUDGET_MICROS });
    return await work(ledger, () => {
      const { summary, reviewFile } = writeResults(trial, ledger, results, isFake);
      console.log(`${summary}\n答えの確認: ${reviewFile}`);
    });
  } finally {
    unlock();
  }
}

const COMMANDS = {
  async sample({ directory }) {
    await writeSample(directory);
    console.log(`見本を作った: ${directory}`);
  },
  async check({ directory, jpyPerUsd }) {
    const trial = await loadTrial(directory);
    console.log(`文書${trial.documentCount}つ・${trial.pages.length}ページ、質問${trial.questions.length}問、スキャン${trial.scans.length}ページを読めた`);
    assertAffordable(trial, NOTHING_CALLED, jpyPerUsd);
  },
  async run({ directory, jpyPerUsd, isFake, unknown }) {
    const apiKey = apiKeyFor({ isFake });
    const trial = await loadTrial(directory);
    const sendFor = isFake ? createFakeClaude(trial) : () => (url, init) => fetch(url, init);
    return withLedger(trial, isFake, async (ledger, showResults) => {
      assertAffordable(trial, ledger, jpyPerUsd);
      if (unknown !== undefined) ledger.decideUnresolved(UNKNOWN_DECISIONS[unknown]);
      const onProgress = (done, all) => {
        if (done % PROGRESS_EVERY === 0 || done === all) console.log(`${done}／${all}（使った額 ${formatYen(ledger.spentMicros())}）`);
      };
      try {
        await runTrial(trial, { ledger, caller: createClaudeCaller({ apiKey, sendFor }), jpyPerUsd, onProgress });
      } catch (error) {
        if (!(error instanceof TrialStop)) throw error;
        showResults();
        console.error(`止めた: ${error.message}`);
        return STOPPED_EXIT;
      }
      showResults();
      return 0;
    });
  },
  async report({ directory, isFake }) {
    const trial = await loadTrial(directory);
    assertHasRun(trial, isFake);
    return withLedger(trial, isFake, async (_ledger, showResults) => showResults());
  },
};

function describeFailure(error) {
  if (error instanceof TrialError || error instanceof CliInputError) return error.message;
  const frames = String(error?.stack).split("\n").filter((line) => /^\s+at /u.test(line));
  return [`予期しない失敗（${error?.name}${error?.code === undefined ? "" : ` ${error.code}`}）。文書の本文が混ざらないよう、内容は出さない`, ...frames].join("\n");
}

try {
  const options = parseCommand(process.argv.slice(2));
  process.exitCode = await COMMANDS[options.command](options) ?? 0;
} catch (error) {
  console.error(describeFailure(error));
  process.exitCode = 1;
}
