import { readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { localImports } from "./cli-arguments.mjs";
import { repositoryFiles } from "./repository-files.mjs";
import { calleeName, constInitializer, lineOf, memberName, parseSource, singleFileChecker, walk } from "./typescript-ast.mjs";

export const SHORTEST_REAL_DEADLINE_MS = 1000;
export const STORAGE_TEST_PATHSPECS = Object.freeze(["tests/*.mjs", "apps/*/tests/*.mjs", "packages/*/tests/*.mjs", "scripts/*.mjs"]);

const LOCAL_STORAGE_MODULE = "miniflare";
const deadlineName = /(?:timeout|deadline)(?:Ms)?$/iu;

function readsLocalStorage(file, sources, seen = new Set()) {
  if (seen.has(file) || !sources.has(file)) return false;
  seen.add(file);
  const text = sources.get(file);
  return ts.preProcessFile(text).importedFiles.some(({ fileName }) => fileName === LOCAL_STORAGE_MODULE)
    || localImports(file, text).some((imported) => readsLocalStorage(imported, sources, seen));
}

function deadlineOf(node) {
  if (ts.isPropertyAssignment(node) && deadlineName.test(node.name.text ?? "")) return node.initializer;
  if (ts.isShorthandPropertyAssignment(node) && deadlineName.test(node.name.text)) return node.name;
  const isAbortTimer = ts.isCallExpression(node) && memberName(node.expression) === "timeout" && calleeName(node.expression.expression) === "AbortSignal";
  return isAbortTimer ? node.arguments[0] : undefined;
}

function shortDeadlines(file, text) {
  const source = parseSource(file, text);
  const checker = singleFileChecker(source);
  const isShort = (deadline) => {
    const value = ts.isIdentifier(deadline) ? constInitializer(checker, deadline) : deadline;
    return value !== null && ts.isNumericLiteral(value) && Number(value.text) > 0 && Number(value.text) < SHORTEST_REAL_DEADLINE_MS;
  };
  const found = [];
  walk(source, (node) => {
    const deadline = deadlineOf(node);
    if (deadline !== undefined && isShort(deadline)) found.push({ line: lineOf(source, node), expression: node.getText(source) });
  });
  return found;
}

export function describeStorageDeadline(file, { line, expression }) {
  return `${file}:${line} が、本物の D1・R2（Miniflare）を使う試験で、時間の上限を ${SHORTEST_REAL_DEADLINE_MS}ms より短くしている（${expression}）。CPU を取り合う CI では、正常な D1・R2 の応答も 100〜200ms を超え、止めたつもりのない側まで時間切れになる（HIRANO-816）。上限は、時計を差し替えた試験でも、偽の相手に渡すだけでも、本番と同じ値のままにし、時計を試験の側で進める：時間切れを見るなら t.mock.timers.enable({ apis: ["setTimeout"] }) と tick、時間切れを来させずに結果を見るなら apps/api/tests/helpers/held-set-timeout.mjs の withSetTimeoutHeld を使う（手本は apps/api/tests/ops-observability.test.mjs）。`;
}

export function storageDeadlines(sources) {
  const reaching = [...sources.keys()].filter((file) => !file.startsWith("scripts/") && readsLocalStorage(file, sources));
  const problems = reaching.flatMap((file) => shortDeadlines(file, sources.get(file)).map((found) => describeStorageDeadline(file, found)));
  return { files: reaching.length, problems };
}

export async function checkStorageDeadlines(root) {
  const files = repositoryFiles(root, STORAGE_TEST_PATHSPECS);
  return storageDeadlines(new Map(await Promise.all(files.map(async (file) => [file, await readFile(path.join(root, file), "utf8")]))));
}
