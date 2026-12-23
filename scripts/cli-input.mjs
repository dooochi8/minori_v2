import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";

export const INPUT_KINDS = Object.freeze(["bytes", "text", "json", "file", "directory", "path", "entry"]);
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
    this.label = label;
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

function optionsOf({ kind = "text", parse = (value) => value, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (!INPUT_KINDS.includes(kind)) throw new TypeError(`kind は ${INPUT_KINDS.join("・")} のどれか: ${kind}`);
  return { kind, parse, maxBytes };
}

const messageOf = (error) => (error instanceof Error ? error.message : String(error));

function failed(file, error) {
  return MISSING_CODES.has(error?.code) ? missing(file) : unreadable(file, messageOf(error));
}

function kindProblem(kind, stats) {
  if (kind === "entry" || kind === "path") return null;
  if (kind === "directory") return stats.isDirectory() ? null : "ディレクトリではない";
  if (stats.isDirectory()) return "ファイルではなくディレクトリ";
  if (kind === "file" && !stats.isFile()) return "通常のファイルではない";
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

export function parseJsonText(text) {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { problem: `JSON として読めない: ${error.message}` };
  }
}

function decoded(kind, bytes) {
  if (kind === "bytes") return { value: bytes };
  let text;
  try {
    text = utf8.decode(bytes);
  } catch {
    return { problem: "UTF-8 として読めない" };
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

export function readInputSync(file, options) {
  const { kind, parse, maxBytes } = optionsOf(options);
  if (kind === "bytes" || kind === "text" || kind === "json") return readContent(file, kind, parse, maxBytes);
  let stats;
  try {
    stats = kind === "entry" ? lstatSync(file) : statSync(file);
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

export async function readInput(file, options) {
  return readInputSync(file, options);
}

export function requireInputSync(label, file, options) {
  const outcome = readInputSync(file, options);
  if (outcome.status === "found") return outcome.value;
  throw new CliInputError(label, outcome);
}

export async function requireInput(label, file, options) {
  return requireInputSync(label, file, options);
}

export function optionalInputSync(label, file, options) {
  const outcome = readInputSync(file, options);
  if (outcome.status === "unreadable") throw new CliInputError(label, outcome);
  return outcome.status === "found" ? outcome.value : null;
}

export async function optionalInput(label, file, options) {
  return optionalInputSync(label, file, options);
}
