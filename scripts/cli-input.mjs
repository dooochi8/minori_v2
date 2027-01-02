import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";

export const INPUT_KINDS = Object.freeze(["bytes", "text", "json", "file-stats", "directory", "path-stats", "link-stats"]);
export const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
export const MISSING_PREFIX = "入力がない: ";
export const UNREADABLE_PREFIX = "入力を読めない: ";
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);
const CHUNK_BYTES = 64 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });

export class CliInputError extends Error {
  constructor(label, outcome) {
    super(describeInput(label, outcome));
    this.name = "CliInputError";
    this.outcome = outcome;
  }
}

export function describeInput(label, outcome) {
  if (outcome.status === "missing") return `${MISSING_PREFIX}${outcome.path}（${label}）`;
  return `${UNREADABLE_PREFIX}${outcome.path}（${label}）: ${outcome.reason}`;
}

const found = (file, value) => ({ status: "found", path: file, value });
const missing = (file) => ({ status: "missing", path: file });
const unreadable = (file, reason) => ({ status: "unreadable", path: file, reason });

export const unreadableInput = (label, file, reason) => new CliInputError(label, unreadable(file, reason));

const asRead = (value) => value;

function optionsOf({ kind = "text", parse, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (!INPUT_KINDS.includes(kind)) throw new TypeError(`kind は ${INPUT_KINDS.join("・")} のどれか: ${kind}`);
  if (kind === "json" && typeof parse !== "function") throw new TypeError("kind が json のときは、形を確かめて違えば理由を投げる parse を渡す");
  return { kind, parse: parse ?? asRead, maxBytes };
}

const messageOf = (error) => (error instanceof Error ? error.message : String(error));

function failed(file, error) {
  return MISSING_CODES.has(error?.code) ? missing(file) : unreadable(file, messageOf(error));
}

function kindProblem(kind, stats) {
  if (kind === "link-stats" || kind === "path-stats") return null;
  if (kind === "directory") return stats.isDirectory() ? null : "ディレクトリではない";
  if (stats.isDirectory()) return "ファイルではなくディレクトリ";
  if (kind === "file-stats" && !stats.isFile()) return "通常のファイルではない";
  return null;
}

function readBounded(descriptor, maxBytes) {
  const chunks = [];
  let total = 0;
  for (;;) {
    const chunk = Buffer.alloc(CHUNK_BYTES);
    const bytesRead = readSync(descriptor, chunk, 0, CHUNK_BYTES, null);
    if (bytesRead === 0) return { bytes: Buffer.concat(chunks, total) };
    total += bytesRead;
    if (total > maxBytes) return { problem: `${maxBytes} バイトを超える` };
    chunks.push(chunk.subarray(0, bytesRead));
  }
}

function jsonProblem(message) {
  if (message.startsWith("Unexpected end")) return "JSON として読めない（途中で終わっている）";
  const position = /\(line (\d+) column (\d+)\)$/u.exec(message);
  return position === null ? "JSON として読めない" : `JSON として読めない（${position[1]} 行 ${position[2]} 列）`;
}

function parseJsonText(text) {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { problem: jsonProblem(error.message) };
  }
}

function decoded(kind, bytes) {
  if (kind === "bytes") return { value: bytes };
  let text;
  try {
    text = utf8.decode(bytes);
  } catch (error) {
    return { problem: error.code === "ERR_STRING_TOO_LONG" ? "Node の文字列の上限を超える" : "UTF-8 として読めない" };
  }
  return kind === "text" ? { value: text } : parseJsonText(text);
}

function parsed(file, value, parse) {
  try {
    return found(file, parse(value, file));
  } catch (error) {
    return unreadable(file, messageOf(error));
  }
}

const byName = (left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0);

function readContent(file, kind, parse, maxBytes) {
  let descriptor;
  try {
    descriptor = openSync(file, "r");
  } catch (error) {
    return failed(file, error);
  }
  try {
    const problem = kindProblem(kind, fstatSync(descriptor));
    if (problem !== null) return unreadable(file, problem);
    const { bytes, problem: tooLarge } = readBounded(descriptor, maxBytes);
    if (tooLarge !== undefined) return unreadable(file, tooLarge);
    const { value, problem: shape } = decoded(kind, bytes);
    return shape === undefined ? parsed(file, value, parse) : unreadable(file, shape);
  } catch (error) {
    return failed(file, error);
  } finally {
    closeSync(descriptor);
  }
}

export function readInput(file, options) {
  const { kind, parse, maxBytes } = optionsOf(options);
  if (kind === "bytes" || kind === "text" || kind === "json") return readContent(file, kind, parse, maxBytes);
  let stats;
  try {
    stats = kind === "link-stats" ? lstatSync(file) : statSync(file);
  } catch (error) {
    return failed(file, error);
  }
  const problem = kindProblem(kind, stats);
  if (problem !== null) return unreadable(file, problem);
  if (kind !== "directory") return parsed(file, stats, parse);
  try {
    return parsed(file, readdirSync(file, { withFileTypes: true }).toSorted(byName), parse);
  } catch (error) {
    return failed(file, error);
  }
}

export function requireInput(label, file, options) {
  const outcome = readInput(file, options);
  if (outcome.status === "found") return outcome.value;
  throw new CliInputError(label, outcome);
}

export function optionalInput(label, file, options) {
  const outcome = readInput(file, options);
  if (outcome.status === "missing") return null;
  if (outcome.status === "unreadable") throw new CliInputError(label, outcome);
  if (outcome.value === null) throw unreadableInput(label, file, "中身が null");
  return outcome.value;
}
