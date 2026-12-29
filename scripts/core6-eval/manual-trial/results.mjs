import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readInput } from "../../cli-input.mjs";
import { assertOutsideGit } from "./inputs.mjs";
import { renderReview, renderSummary, reviewQuestions } from "./report.mjs";
import { readScans, writeCheckFiles } from "./scan-check.mjs";
import { TrialError } from "./trial-error.mjs";

const SQLITE_BUSY = 5;

function privateDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertOutsideGit(directory);
  chmodSync(directory, 0o700);
  return directory;
}

const directoryOf = (trial, isFake) => path.join(trial.root, isFake ? "results-fake" : "results-real");
const ledgerIn = (directory) => path.join(directory, "ledger.jsonl");

export function assertHasRun(trial, isFake) {
  if (readInput(ledgerIn(directoryOf(trial, isFake)), { kind: "file-stats" }).status === "missing") throw new TrialError("まだ run を動かしていないので、作る表が無い");
}

export function openResults(trial, isFake) {
  const directory = privateDirectory(directoryOf(trial, isFake));
  return { directory, scanCheck: privateDirectory(path.join(directory, "scan-check")), ledgerFile: ledgerIn(directory) };
}

export function lockResults({ directory }) {
  const lock = new DatabaseSync(path.join(directory, "running.lock"));
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if (error.errcode !== SQLITE_BUSY) throw error;
    throw new TrialError("同じディレクトリで、別の実行が動いている。二重に呼ばないように止めた");
  }
  return () => lock.close();
}

export function writeResults(trial, ledger, { directory, scanCheck }, isFake) {
  const readings = readScans(trial, ledger, scanCheck);
  writeCheckFiles(readings, scanCheck);
  const view = { trial, ledger, reviews: reviewQuestions(trial, ledger), readings, isFake };
  const summary = renderSummary(view);
  const reviewFile = path.join(directory, "review.html");
  writeFileSync(path.join(directory, "summary.md"), summary, { mode: 0o600 });
  writeFileSync(reviewFile, renderReview(view), { mode: 0o600 });
  return { summary, reviewFile };
}
