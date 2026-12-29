import { writeFileSync } from "node:fs";
import path from "node:path";
import { optionalInput } from "../../cli-input.mjs";
import { readScannedPages } from "./prompts.mjs";
import { scanCall } from "./run.mjs";
import { withoutSpaces } from "./search.mjs";

export const UNCHECKED_LINE = "【未確認】画像と見比べて、下の文字の間違いを直す。「〓」も正しい字に直す。全部見終わったら、この行を消す。";
const UNCHECKED_MARK = "【未確認】";
const UNREADABLE_MARK = /〓/gu;
const isFinished = (text) => withoutSpaces(text) !== "" && !text.includes(UNCHECKED_MARK) && !text.includes("〓");

export function editDistance(left, right) {
  const source = [...left];
  const target = [...right];
  let previous = Array.from({ length: target.length + 1 }, (_, index) => index);
  source.forEach((character, row) => {
    const current = [row + 1];
    target.forEach((other, column) => {
      current.push(Math.min(previous[column + 1] + 1, current[column] + 1, previous[column] + (character === other ? 0 : 1)));
    });
    previous = current;
  });
  return previous[target.length];
}

const checkFile = (directory, { name, fingerprint }) => path.join(directory, `${name}-${fingerprint}.txt`);
const draftOf = (directory, scan) => optionalInput("見比べて直した文字", checkFile(directory, scan));

function checkedText(directory, scan) {
  if (scan.correctText !== null) return scan.correctText;
  const draft = draftOf(directory, scan);
  return draft !== null && isFinished(draft) ? draft : null;
}

export function readScans(trial, ledger, directory) {
  return trial.scanGroups.flatMap((group) => {
    const result = ledger.resultOf(scanCall(group).key);
    const texts = result?.outcome === "succeeded" ? readScannedPages(result.output, group.images.length) : null;
    return group.images.map((scan, index) => {
      if (texts === null) return { scan, status: result === null ? "waiting" : "failed" };
      const text = texts[index];
      const correct = checkedText(directory, scan);
      const unreadable = text.match(UNREADABLE_MARK)?.length ?? 0;
      if (correct === null) return { scan, status: "unchecked", text, unreadable };
      return { scan, status: "checked", text, unreadable, mistakes: editDistance(withoutSpaces(text), withoutSpaces(correct)), characters: [...withoutSpaces(correct)].length };
    });
  });
}

export function writeCheckFiles(readings, directory) {
  for (const { scan, status, text } of readings) {
    if (status !== "unchecked" || draftOf(directory, scan) !== null) continue;
    writeFileSync(checkFile(directory, scan), `${UNCHECKED_LINE}\n${text}\n`, { flag: "wx", mode: 0o600 });
  }
}
