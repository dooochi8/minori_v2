import { readFile } from "node:fs/promises";

import fc from "fast-check";

const FAILURE_TOKENS = new Set(["5xx", "uncaught", "secret-leak", "error-shape", "console-error", "off-map", "no-alert", "invariant"]);

function stringShape(value) {
  if (value.length === 0) return "string(empty)";
  if (/\p{Cc}/u.test(value)) return "string(control)";
  return [...value].length <= 64 ? "string(short)" : "string(long)";
}

function numberShape(value) {
  if (!Number.isFinite(value)) return "number(nonfinite)";
  if (!Number.isInteger(value)) return "number(fraction)";
  if (value < 0) return "number(negative)";
  return value === 0 ? "number(zero)" : "number(positive)";
}

export function valueShape(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length === 0 ? "array(empty)" : "array(n)";
  if (typeof value === "string") return stringShape(value);
  if (typeof value === "number") return numberShape(value);
  if (typeof value === "boolean") return "boolean";
  const entries = Object.keys(value).sort().map((key) => `${key}:${valueShape(value[key])}`);
  return `{${entries.join(",")}}`;
}

const FUZZ_PREFIXES = new Set(["api", "prop", "ui"]);
const FINGERPRINT_SHAPE = "fingerprint は「<接頭辞> <対象>;<トークン>;<入力形>」にする（接頭辞は api・prop・ui）";

export function fingerprint({ prefix, target, token, input }) {
  if (!FUZZ_PREFIXES.has(prefix)) throw new Error(`${FINGERPRINT_SHAPE}: 接頭辞 ${prefix}`);
  if (!FAILURE_TOKENS.has(token)) throw new Error(`fuzzing.md の表にないトークン: ${token}`);
  return `${prefix} ${target};${token};${input}`;
}

export function parseFingerprint(text) {
  const parts = typeof text === "string" ? text.split(";") : [];
  const head = parts.length === 3 ? /^([a-z]+) (\S.*)$/u.exec(parts[0]) : null;
  if (head === null || !/^\S(?:.*\S)?$/u.test(parts[2])) throw new Error(`${FINGERPRINT_SHAPE}: ${JSON.stringify(text)}`);
  const parsed = { prefix: head[1], target: head[2], token: parts[1], input: parts[2] };
  fingerprint(parsed);
  return parsed;
}

export function knownKey(failure) {
  return `${failure.fingerprint}\n${failure.detail}`;
}

export function parseKnownFailures(entries) {
  const known = new Map();
  for (const entry of entries) {
    try {
      parseFingerprint(entry?.fingerprint);
    } catch (error) {
      throw new Error(`既知の失敗 ${JSON.stringify(entry)}: ${error.message}`);
    }
    if (typeof entry.detail !== "string" || entry.detail === "") throw new Error(`既知の失敗 ${entry.fingerprint} に detail がない`);
    if (typeof entry.issue !== "string" || !/^HIRANO-\d+$/u.test(entry.issue)) {
      throw new Error(`既知の失敗 ${entry.fingerprint} に Linear のイシュー ID がない`);
    }
    const key = knownKey(entry);
    if (known.has(key)) throw new Error(`既知の失敗 ${entry.fingerprint}（${entry.detail}）が重複している`);
    known.set(key, entry);
  }
  return known;
}

export async function loadKnownFailures(url) {
  return parseKnownFailures(JSON.parse(await readFile(url, "utf8")));
}

export async function checkProperty({ arbitrary, examine, describe, runs, seed, path, known }) {
  const observed = [];
  const knownHits = new Map();
  let lastFailure = null;
  const property = fc.asyncProperty(arbitrary, async (input) => {
    let result;
    try {
      result = await examine(input);
    } catch (error) {
      lastFailure = null;
      throw error;
    }
    observed.push(result.observation);
    if (result.failure === null) return true;
    const key = knownKey(result.failure);
    if (known.has(key)) {
      knownHits.set(key, known.get(key));
      return true;
    }
    lastFailure = { input, failure: result.failure };
    return false;
  });
  const details = await fc.check(property, { numRuns: runs, seed, ...(path === undefined ? {} : { path }) });
  const summary = { seed: details.seed, runs, observed, known: [...knownHits.values()] };
  if (!details.failed) return { ok: true, ...summary };
  if (lastFailure === null) throw details.errorInstance;
  return {
    ok: false,
    ...summary,
    path: details.counterexamplePath,
    ...lastFailure.failure,
    input: describe(lastFailure.input),
  };
}

export function redact(value, secrets, limit = 2_000) {
  let text = JSON.stringify(value);
  for (const secret of Object.values(secrets)) text = text.replaceAll(secret, "[REDACTED]");
  return text.length > limit ? `${text.slice(0, limit)}…(${text.length} 文字)` : text;
}
