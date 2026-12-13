import { readFile } from "node:fs/promises";

export const contractPath = "docs/requirements/v0.7/04-api-contract.yaml";
export const allowlistPath = "tests/api-contract-routes.allowlist.json";
export const apiPrefix = "/api/v1";
export const httpMethods = ["get", "put", "post", "delete", "patch", "head", "options", "trace"];

const repositoryRoot = new URL("../", import.meta.url);
const pathItemFields = new Set(["parameters", "summary", "description", "servers", "$ref"]);
const operationPattern = new RegExp(`^(${httpMethods.map((method) => method.toUpperCase()).join("|")}) /\\S*$`, "u");
const supportedRoutePath = /^[A-Za-z0-9_\-./:]*$/u;

export function parseContractOperations(contractText) {
  const operations = new Set();
  const unreadable = [];
  let inPaths = false;
  let currentPath = null;
  for (const [index, line] of contractText.split(/\r?\n/u).entries()) {
    if (/^\S/u.test(line)) {
      inPaths = line.trimEnd() === "paths:";
      currentPath = null;
      continue;
    }
    if (!inPaths || line.trim() === "") continue;
    const pathKey = /^ {2}(\S.*?):\s*$/u.exec(line);
    if (pathKey) {
      currentPath = pathKey[1].startsWith("/") ? pathKey[1] : null;
      if (currentPath === null) unreadable.push(`${index + 1} 行目: ${line.trim()}`);
      continue;
    }
    const fieldKey = /^ {4}(\S+?):/u.exec(line);
    if (!fieldKey || currentPath === null) continue;
    if (httpMethods.includes(fieldKey[1])) {
      operations.add(`${fieldKey[1].toUpperCase()} ${currentPath}`);
    } else if (!pathItemFields.has(fieldKey[1])) {
      unreadable.push(`${index + 1} 行目: ${line.trim()}`);
    }
  }
  return { operations, unreadable };
}

export function collectImplementedOperations(routes) {
  const operations = new Set();
  const unsupported = new Set();
  for (const { method, path, handler } of routes) {
    if (!path.startsWith(`${apiPrefix}/`)) continue;
    if (method === "ALL" && path.endsWith("*")) continue;
    if (handler.length >= 2) continue;
    if (!supportedRoutePath.test(path)) {
      unsupported.add(`${method} ${path}`);
      continue;
    }
    operations.add(`${method} ${path.slice(apiPrefix.length).replace(/:([A-Za-z0-9_]+)/gu, "{$1}")}`);
  }
  return { operations, unsupported: [...unsupported].sort() };
}

export function parseAllowlist(value) {
  const problems = [];
  const sides = ["contractOnly", "implementationOnly"];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { allowlist: null, problems: [`${allowlistPath} は contractOnly と implementationOnly を持つオブジェクトにする`] };
  }
  for (const key of Object.keys(value)) {
    if (!sides.includes(key)) problems.push(`${allowlistPath} に知らないキー ${key} がある`);
  }
  const seen = new Set();
  for (const side of sides) {
    if (!Array.isArray(value[side])) {
      problems.push(`${allowlistPath} の ${side} が配列でない`);
      continue;
    }
    for (const entry of value[side]) {
      const operation = typeof entry?.operation === "string" ? entry.operation : "";
      if (!operationPattern.test(operation)) problems.push(`${allowlistPath} の ${side} に操作の書き方が違う項目がある: ${JSON.stringify(entry)}`);
      if (typeof entry?.reason !== "string" || entry.reason.trim() === "") problems.push(`${allowlistPath} の ${operation} に理由がない`);
      if (seen.has(operation)) problems.push(`${allowlistPath} に ${operation} が重複している`);
      seen.add(operation);
    }
  }
  if (problems.length > 0) return { allowlist: null, problems };
  return {
    allowlist: {
      contractOnly: new Set(value.contractOnly.map((entry) => entry.operation)),
      implementationOnly: new Set(value.implementationOnly.map((entry) => entry.operation)),
    },
    problems,
  };
}

function classify({ ownSide, otherSide, allowed }) {
  const drift = [...ownSide].filter((operation) => !otherSide.has(operation));
  return {
    unexpected: drift.filter((operation) => !allowed.has(operation)).sort(),
    resolved: [...allowed].filter((operation) => ownSide.has(operation) && !drift.includes(operation)).sort(),
    unknown: [...allowed].filter((operation) => !ownSide.has(operation)).sort(),
  };
}

export function compareOperations({ contract, implemented, allowlist }) {
  return {
    contractOnly: classify({ ownSide: contract, otherSide: implemented, allowed: allowlist.contractOnly }),
    implementationOnly: classify({ ownSide: implemented, otherSide: contract, allowed: allowlist.implementationOnly }),
  };
}

const unexpectedMessages = {
  contractOnly: (operation) =>
    `契約の操作 ${operation} が実装にない。実装するか、未実装の理由を ${allowlistPath} の contractOnly に書く`,
  implementationOnly: (operation) =>
    `契約にないルート ${operation} が実装にある。${contractPath} に足すか、契約へ入れない理由を ${allowlistPath} の implementationOnly に書く`,
};

export function driftProblems(result) {
  return ["implementationOnly", "contractOnly"].flatMap((side) => result[side].unexpected.map(unexpectedMessages[side]));
}

export function removableNotices(result) {
  return ["contractOnly", "implementationOnly"].flatMap((side) => [
    ...result[side].resolved.map((operation) => `${allowlistPath} の ${side} から外せる（ずれが解消した）: ${operation}`),
    ...result[side].unknown.map((operation) =>
      `${allowlistPath} の ${side} から外せる（${side === "contractOnly" ? "契約" : "実装"}にない。書き誤りか削除済み）: ${operation}`),
  ]);
}

export async function readContractText() {
  return readFile(new URL(contractPath, repositoryRoot), "utf8");
}

export async function readAllowlistValue() {
  return JSON.parse(await readFile(new URL(allowlistPath, repositoryRoot), "utf8"));
}
