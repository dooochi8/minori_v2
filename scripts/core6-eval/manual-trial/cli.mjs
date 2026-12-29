#!/usr/bin/env node
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { CliInputError, requireInput } from "../../cli-input.mjs";
import { createClaudeCaller } from "./claude.mjs";
import { createFakeClaude } from "./fake.mjs";
import { loadTrial, trialIdentity } from "./inputs.mjs";
import { CallLedger } from "./ledger.mjs";
import { renderReview, renderSummary, reviewQuestions } from "./report.mjs";
import { BUDGET_JPY, MICROS_PER_JPY, expectedCost, runTrial } from "./run.mjs";
import { writeSample } from "./sample.mjs";
import { readScans, writeCheckFiles } from "./scan-check.mjs";
import { TrialError, TrialStop } from "./trial-error.mjs";

const USAGE = `使い方:
  node scripts/core6-eval/manual-trial/cli.mjs sample <新しいディレクトリ>
  node scripts/core6-eval/manual-trial/cli.mjs check <試しのディレクトリ> [--jpy-per-usd 150]
  node scripts/core6-eval/manual-trial/cli.mjs run <試しのディレクトリ> --fake|--real [--jpy-per-usd 150] [--unknown retry|skip] [--restart]
  node scripts/core6-eval/manual-trial/cli.mjs report <試しのディレクトリ> --fake|--real [--jpy-per-usd 150]
--real は本物の Claude を呼び、料金がかかる（上限${BUDGET_JPY}円）。キーは環境変数 ANTHROPIC_API_KEY から読む。`;
const UNKNOWN_DECISIONS = { retry: "retried", skip: "skipped" };
const JPY_PER_USD = { default: "150", min: 100, max: 250 };
const MODE_OPTIONS = ["fake", "real"];
const COMMAND_OPTIONS = { sample: [], check: ["jpy-per-usd"], run: [...MODE_OPTIONS, "jpy-per-usd", "unknown", "restart"], report: [...MODE_OPTIONS, "jpy-per-usd"] };
const PROGRESS_EVERY = 10;
const STOPPED_EXIT = 3;

const inYen = (micros) => `${(micros / MICROS_PER_JPY).toFixed(1)}円`;

function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: { fake: { type: "boolean" }, real: { type: "boolean" }, restart: { type: "boolean" }, unknown: { type: "string" }, "jpy-per-usd": { type: "string" } },
    });
  } catch (error) {
    throw new TrialError(`${error.message}\n${USAGE}`);
  }
  const { values, positionals: [command, directory, ...rest] } = parsed;
  if (!Object.hasOwn(COMMAND_OPTIONS, command ?? "") || directory === undefined || rest.length > 0) throw new TrialError(USAGE);
  const extra = Object.keys(values).find((name) => !COMMAND_OPTIONS[command].includes(name));
  if (extra !== undefined) throw new TrialError(`${command} に --${extra} は付けられない\n${USAGE}`);
  if (COMMAND_OPTIONS[command].includes("real") && (values.fake === true) === (values.real === true)) throw new TrialError(`--fake か --real のどちらか1つを付ける\n${USAGE}`);
  const jpyPerUsd = Number(values["jpy-per-usd"] ?? JPY_PER_USD.default);
  if (!Number.isInteger(jpyPerUsd) || jpyPerUsd < JPY_PER_USD.min || jpyPerUsd > JPY_PER_USD.max) throw new TrialError(`--jpy-per-usd は${JPY_PER_USD.min}〜${JPY_PER_USD.max}の整数にする`);
  if (values.unknown !== undefined && !Object.hasOwn(UNKNOWN_DECISIONS, values.unknown)) throw new TrialError("--unknown は retry か skip にする");
  return { command, directory, jpyPerUsd, isFake: values.fake === true, restart: values.restart === true, unknown: values.unknown };
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

function lockResults(results) {
  const file = path.join(results, "running.pid");
  const create = () => writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    create();
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const pid = Number(requireInput("実行中の印", file));
    if (Number.isInteger(pid) && pid > 0 && isRunning(pid)) throw new TrialError("同じディレクトリで、別の実行が動いている。二重に呼ばないように止めた");
    rmSync(file);
    create();
  }
  return () => rmSync(file);
}

function apiKeyFor({ isFake }) {
  if (isFake) return "fake-key";
  if (process.env.CI) throw new TrialError("CI では本物の Claude を呼ばない");
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new TrialError("環境変数 ANTHROPIC_API_KEY が無い");
  return key;
}

function openResults(trial, { isFake }) {
  const directory = path.join(trial.root, isFake ? "results-fake" : "results-real");
  const scanCheck = path.join(directory, "scan-check");
  mkdirSync(scanCheck, { recursive: true, mode: 0o700 });
  return { directory, scanCheck, ledgerFile: path.join(directory, "ledger.jsonl") };
}

function writeResults(trial, ledger, results, { isFake }) {
  const readings = readScans(trial, ledger, results.scanCheck);
  writeCheckFiles(readings, results.scanCheck);
  const view = { trial, ledger, reviews: reviewQuestions(trial, ledger), readings, isFake };
  const summary = renderSummary(view);
  writeFileSync(path.join(results.directory, "summary.md"), summary, { mode: 0o600 });
  writeFileSync(path.join(results.directory, "review.html"), renderReview(view), { mode: 0o600 });
  console.log(summary);
  console.log(`答えの確認: ${path.join(results.directory, "review.html")}`);
}

function printEstimate(trial, jpyPerUsd) {
  const { rewrites, answers, scans } = expectedCost(trial, jpyPerUsd);
  const total = rewrites + answers + scans;
  console.log(`見積もり: 約${inYen(total)}（言い換え${inYen(rewrites)}、答え${inYen(answers)}、スキャン${trial.scans.length}ページ${inYen(scans)}。1ドル${jpyPerUsd}円）。上限${BUDGET_JPY}円`);
  if (total > BUDGET_JPY * MICROS_PER_JPY) throw new TrialError("見積もりが上限を超えるので始めない");
}

async function withLedger(options, work) {
  const trial = await loadTrial(options.directory);
  const results = openResults(trial, options);
  const unlock = lockResults(results.directory);
  try {
    const ledger = new CallLedger({ file: results.ledgerFile, budgetMicros: BUDGET_JPY * MICROS_PER_JPY });
    ledger.open(trialIdentity(trial, options.jpyPerUsd), options);
    return await work(trial, ledger, results);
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
    printEstimate(trial, jpyPerUsd);
  },
  async run(options) {
    const apiKey = apiKeyFor(options);
    return withLedger(options, async (trial, ledger, results) => {
      printEstimate(trial, options.jpyPerUsd);
      if (options.unknown !== undefined) ledger.decidePending(UNKNOWN_DECISIONS[options.unknown]);
      const sendFor = options.isFake ? createFakeClaude(trial) : () => (url, init) => fetch(url, init);
      const onProgress = (done, all) => {
        if (done % PROGRESS_EVERY === 0 || done === all) console.log(`${done}／${all}（使った額 ${inYen(ledger.spentMicros())}）`);
      };
      try {
        await runTrial(trial, { ledger, caller: createClaudeCaller({ apiKey, sendFor }), jpyPerUsd: options.jpyPerUsd, onProgress });
      } catch (error) {
        if (!(error instanceof TrialStop)) throw error;
        writeResults(trial, ledger, results, options);
        console.error(`途中で止めた: ${error.message}`);
        return STOPPED_EXIT;
      }
      writeResults(trial, ledger, results, options);
      return 0;
    });
  },
  async report(options) {
    return withLedger(options, async (trial, ledger, results) => writeResults(trial, ledger, results, options));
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
