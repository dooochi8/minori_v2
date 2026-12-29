import path from "node:path";
import { realpathSync } from "node:fs";
import { parsePngOutput } from "../../../packages/contracts/dist/png-output.js";
import { isRecord } from "../../../packages/contracts/src/record.ts";
import { optionalInput, readInput, requireInput, unreadableInput } from "../../cli-input.mjs";
import { sha256Hex } from "../../sha256.mjs";
import { isNonBlankText } from "../../text-value.mjs";
import { PASSED_PAGES, holdsEvidence, splitPages, withoutSpaces } from "./search.mjs";
import { TrialError } from "./trial-error.mjs";

const TRIAL_LABEL = "試しのディレクトリ";
export const KINDS = Object.freeze({ written: "書き言葉", spoken: "話し言葉", hiragana: "ひらがなだけ", absent: "文書に無い" });
const REQUIRED_QUESTIONS = Object.freeze({ written: 15, spoken: 10, hiragana: 5, absent: 10 });
const MAX_SCANNED_PAGES = 20;
export const SCANS_PER_CALL = 3;
const MAX_LONG_SIDE = 1_568;
const LONGEST_NAME = 100;
const LONGEST_QUESTION = 500;
const QUESTION_ID = /^q\d{2}$/u;
const HIRAGANA_ONLY = /^[\p{Script=Hiragana}ー、。？！?!\s]+$/u;

function filesIn(label, directory, suffixes) {
  const visible = requireInput(label, directory, { kind: "directory" }).filter(({ name }) => !name.startsWith("."));
  for (const entry of visible) {
    if (!entry.isFile() || !suffixes.some((suffix) => entry.name.endsWith(suffix))) {
      throw unreadableInput(label, path.join(directory, entry.name), `ここには ${suffixes.join("・")} の通常のファイルだけを置く`);
    }
  }
  return visible.map(({ name }) => name);
}

export function assertOutsideGit(directory) {
  const real = realpathSync(directory);
  for (let current = real; ; current = path.dirname(current)) {
    const marker = path.join(current, ".git");
    if (readInput(marker, { kind: "link-stats" }).status !== "missing") {
      throw new TrialError("試しのディレクトリが Git の作業場所の中にある。園の文書と答えを誤って公開しないよう、リポジトリの外に置く");
    }
    if (current === path.dirname(current)) return real;
  }
}

function loadDocuments(root) {
  const directory = path.join(root, "documents");
  const documents = filesIn("マニュアルの文書", directory, [".txt"]).map((file) => {
    const name = path.basename(file, ".txt").normalize("NFKC");
    const location = path.join(directory, file);
    if (name.length > LONGEST_NAME) throw unreadableInput("マニュアルの文書", location, `ファイル名は${LONGEST_NAME}文字まで`);
    const pages = splitPages(name, requireInput("マニュアルの文書", location));
    if (pages.length === 0) throw unreadableInput("マニュアルの文書", location, "文字が無い");
    return { name, pages };
  });
  if (documents.length === 0) throw unreadableInput("マニュアルの文書", directory, ".txt が1つも無い");
  return documents;
}

function readEvidence(value, pages, where) {
  if (!Array.isArray(value) || !value.every((place) => isRecord(place) && isNonBlankText(place.document) && Number.isInteger(place.page) && isNonBlankText(place.quote))) {
    throw new Error(`${where}: evidence は { document, page, quote } の配列にする`);
  }
  const places = value.map(({ document, page, quote }) => ({ document: document.normalize("NFKC"), page, quote }));
  places.forEach((place, index) => {
    const holding = pages.filter((page) => holdsEvidence(page, [place])).length;
    if (holding === 0) throw new Error(`${where}: evidence の${index + 1}件目の quote が、その文書のそのページに無い（長いページの区切りをまたぐなら、quote を短くする）`);
    if (holding > 1) throw new Error(`${where}: evidence の${index + 1}件目の quote が、そのページを分けた${holding}か所に当たる。答えの場所だけに当たるよう、quote を長くする`);
  });
  return places;
}

function readQuestion(value, index, pages) {
  if (!isRecord(value) || !QUESTION_ID.test(value.id)) throw new Error(`${index + 1}件目: id を q01 の形にする`);
  const { id, kind, question } = value;
  if (!Object.hasOwn(KINDS, kind)) throw new Error(`${id}: kind は ${Object.keys(KINDS).join("・")} のどれか`);
  if (!isNonBlankText(question) || question.length > LONGEST_QUESTION) throw new Error(`${id}: question は1〜${LONGEST_QUESTION}文字にする`);
  if (kind === "hiragana" && !HIRAGANA_ONLY.test(question)) throw new Error(`${id}: ひらがなだけの質問に、ほかの文字がある`);
  const evidence = readEvidence(value.evidence, pages, id);
  if ((kind === "absent") !== (evidence.length === 0)) throw new Error(`${id}: evidence は、文書に無い質問では空、ほかの質問では1件以上にする`);
  return { id, kind, question, evidence };
}

function parseQuestions(value, pages) {
  if (!Array.isArray(value)) throw new Error("質問の配列にする");
  const questions = value.map((entry, index) => readQuestion(entry, index, pages));
  if (new Set(questions.map(({ id }) => id)).size !== questions.length) throw new Error("同じ id が2つある");
  for (const [kind, required] of Object.entries(REQUIRED_QUESTIONS)) {
    const count = questions.filter((question) => question.kind === kind).length;
    if (count !== required) throw new Error(`${KINDS[kind]}（${kind}）の質問は${required}件にする: いま${count}件`);
  }
  return questions;
}

async function loadScan(directory, file) {
  const location = path.join(directory, file);
  const parsed = await parsePngOutput(requireInput("スキャンの画像", location, { kind: "bytes" }).toString("base64"));
  if (parsed.kind !== "image") throw unreadableInput("スキャンの画像", location, "5MiB までの正しい PNG ではない");
  const { width, height, pngBase64 } = parsed.image;
  if (Math.max(width, height) > MAX_LONG_SIDE) throw unreadableInput("スキャンの画像", location, `長い辺を${MAX_LONG_SIDE}ピクセルまでに縮める: いま${Math.max(width, height)}`);
  const name = path.basename(file, ".png");
  const correctFile = path.join(directory, `${name}.txt`);
  const correctText = optionalInput("スキャンの正しい文字", correctFile);
  if (correctText !== null && withoutSpaces(correctText) === "") throw unreadableInput("スキャンの正しい文字", correctFile, "文字が無い");
  if (correctText?.includes("〓")) throw unreadableInput("スキャンの正しい文字", correctFile, "「〓」が残っている。正しい字に直す");
  return { name, fingerprint: sha256Hex(pngBase64).slice(0, 8), width, height, pngBase64, correctText };
}

async function loadScans(root) {
  const directory = path.join(root, "scans");
  if (readInput(directory, { kind: "directory" }).status === "missing") return [];
  const present = filesIn("スキャンの画像", directory, [".png", ".txt"]);
  const files = present.filter((file) => file.endsWith(".png"));
  const orphan = present.find((file) => file.endsWith(".txt") && !files.includes(`${path.basename(file, ".txt")}.png`));
  if (orphan !== undefined) throw unreadableInput("スキャンの正しい文字", path.join(directory, orphan), "同じ名前の .png が無い");
  if (files.length > MAX_SCANNED_PAGES) throw unreadableInput("スキャンの画像", directory, `${MAX_SCANNED_PAGES}枚までにする: いま${files.length}枚`);
  return Promise.all(files.map((file) => loadScan(directory, file)));
}

const inGroups = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

export async function loadTrial(directory) {
  requireInput(TRIAL_LABEL, directory, { kind: "directory" });
  const root = assertOutsideGit(directory);
  const documents = loadDocuments(root);
  const pages = documents.flatMap((document) => document.pages);
  if (pages.length <= PASSED_PAGES) throw new TrialError(`文書が${pages.length}ページしかない。${PASSED_PAGES}ページを渡すと必ず当たるので、探し方の試しにならない`);
  const questions = requireInput("質問", path.join(root, "questions.json"), { kind: "json", parse: (value) => parseQuestions(value, pages) });
  const scans = await loadScans(root);
  return {
    root, documentCount: documents.length, pages, questions, scans,
    scanGroups: inGroups(scans, SCANS_PER_CALL).map((images, index) => ({ name: `scan:${index + 1}`, images })),
  };
}
