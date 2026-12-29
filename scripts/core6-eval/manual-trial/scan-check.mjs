import { writeFileSync } from "node:fs";
import path from "node:path";
import { optionalInput } from "../../cli-input.mjs";
import { readScannedPages } from "./prompts.mjs";
import { normalizeText, withoutSpaces } from "./search.mjs";

export const UNCHECKED_LINE = "【未確認】画像と見比べて、下の文字の間違いを直す。全部見終わったら、この行を消す。";
const UNREADABLE_MARK = /〓/gu;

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

const comparable = (text) => withoutSpaces(text);

function checkedText(directory, scan) {
  if (scan.correctText !== null) return scan.correctText;
  const text = optionalInput("見比べて直した文字", path.join(directory, `${scan.name}.txt`));
  return text === null || normalizeText(text).startsWith(normalizeText(UNCHECKED_LINE)) ? null : text;
}

export function readScans(trial, ledger, directory) {
  return trial.scanGroups.flatMap(({ key, images }) => {
    const result = ledger.resultOf(key);
    const texts = result?.outcome === "succeeded" ? readScannedPages(result.output, images.length) : null;
    return images.map((scan, index) => {
      if (texts === null) return { scan, status: result === null ? "waiting" : "failed" };
      const text = texts[index];
      const correct = checkedText(directory, scan);
      const unreadable = text.match(UNREADABLE_MARK)?.length ?? 0;
      if (correct === null) return { scan, status: "unchecked", text, unreadable };
      return { scan, status: "checked", text, unreadable, mistakes: editDistance(comparable(text), comparable(correct)), characters: [...comparable(correct)].length };
    });
  });
}

export function writeCheckFiles(readings, directory) {
  for (const { scan, status, text } of readings) {
    const file = path.join(directory, `${scan.name}.txt`);
    if (status !== "unchecked" || optionalInput("見比べて直した文字", file) !== null) continue;
    writeFileSync(file, `${UNCHECKED_LINE}\n${text}\n`, { flag: "wx", mode: 0o600 });
  }
}
