import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { lstat, open, readdir, stat } from "node:fs/promises";

export const INPUT_KINDS = Object.freeze(["text", "json", "file", "directory", "path", "entry"]);
export const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);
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
  if (outcome.status === "missing") return `入力がない: ${outcome.path}（${label}）`;
  return `入力を読めない: ${outcome.path}（${label}）: ${outcome.reason}`;
}

const found = (file, value) => ({ status: "found", path: file, value });
const missing = (file) => ({ status: "missing", path: file });
const unreadable = (file, reason) => ({ status: "unreadable", path: file, reason });

function optionsOf({ kind = "text", parse = (value) => value, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (!INPUT_KINDS.includes(kind)) throw new TypeError(`kind は ${INPUT_KINDS.join("・")} のどれか: ${kind}`);
  return { kind, parse, maxBytes };
}

function failed(file, error) {
  if (MISSING_CODES.has(error?.code)) return missing(file);
  return unreadable(file, error instanceof Error ? error.message : String(error));
}

function kindProblem(kind, stats, maxBytes) {
  if (kind === "entry" || kind === "path") return null;
  if (kind === "directory") return stats.isDirectory() ? null : "ディレクトリではない";
  if (stats.isDirectory()) return "ファイルではなくディレクトリ";
  if (!stats.isFile()) return "通常のファイルではない";
  if (kind !== "file" && stats.size > maxBytes) return `${maxBytes} バイトを超える（${stats.size} バイト）`;
  return null;
}

function decoded(kind, bytes) {
  let text;
  try {
    text = utf8.decode(bytes);
  } catch {
    return { problem: "UTF-8 として読めない" };
  }
  if (kind === "text") return { value: text };
  const json = parseJsonText(text);
  return json.status === "found" ? { value: json.value } : { problem: json.reason };
}

export function parseJsonText(text) {
  try {
    return { status: "found", value: JSON.parse(text) };
  } catch (error) {
    return { status: "unreadable", reason: `JSON として読めない: ${error.message}` };
  }
}

function parsed(file, value, parse) {
  try {
    return found(file, parse(value, file));
  } catch (error) {
    return unreadable(file, error instanceof Error ? error.message : String(error));
  }
}

const sortedByName = (entries) => entries.toSorted((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

export async function readInput(file, options) {
  const { kind, parse, maxBytes } = optionsOf(options);
  if (kind === "text" || kind === "json") {
    let handle;
    try {
      handle = await open(file, "r");
    } catch (error) {
      return failed(file, error);
    }
    try {
      const problem = kindProblem(kind, await handle.stat(), maxBytes);
      if (problem !== null) return unreadable(file, problem);
      const { value, problem: shape } = decoded(kind, await handle.readFile());
      return shape === undefined ? parsed(file, value, parse) : unreadable(file, shape);
    } catch (error) {
      return failed(file, error);
    } finally {
      await handle.close();
    }
  }
  let stats;
  try {
    stats = kind === "entry" ? await lstat(file) : await stat(file);
  } catch (error) {
    return failed(file, error);
  }
  const problem = kindProblem(kind, stats, maxBytes);
  if (problem !== null) return unreadable(file, problem);
  if (kind !== "directory") return parsed(file, stats, parse);
  try {
    return parsed(file, sortedByName(await readdir(file, { withFileTypes: true })), parse);
  } catch (error) {
    return failed(file, error);
  }
}

function readAllSync(descriptor, size) {
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const bytesRead = readSync(descriptor, buffer, offset, size - offset, offset);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  return buffer.subarray(0, offset);
}

export function readInputSync(file, options) {
  const { kind, parse, maxBytes } = optionsOf(options);
  if (kind === "text" || kind === "json") {
    let descriptor;
    try {
      descriptor = openSync(file, "r");
    } catch (error) {
      return failed(file, error);
    }
    try {
      const stats = fstatSync(descriptor);
      const problem = kindProblem(kind, stats, maxBytes);
      if (problem !== null) return unreadable(file, problem);
      const { value, problem: shape } = decoded(kind, readAllSync(descriptor, stats.size));
      return shape === undefined ? parsed(file, value, parse) : unreadable(file, shape);
    } catch (error) {
      return failed(file, error);
    } finally {
      closeSync(descriptor);
    }
  }
  let stats;
  try {
    stats = kind === "entry" ? lstatSync(file) : statSync(file);
  } catch (error) {
    return failed(file, error);
  }
  const problem = kindProblem(kind, stats, maxBytes);
  if (problem !== null) return unreadable(file, problem);
  if (kind !== "directory") return parsed(file, stats, parse);
  try {
    return parsed(file, sortedByName(readdirSync(file, { withFileTypes: true })), parse);
  } catch (error) {
    return failed(file, error);
  }
}

function valueOf(label, outcome) {
  if (outcome.status === "found") return outcome.value;
  throw new CliInputError(label, outcome);
}

export async function requireInput(label, file, options) {
  return valueOf(label, await readInput(file, options));
}

export function requireInputSync(label, file, options) {
  return valueOf(label, readInputSync(file, options));
}
