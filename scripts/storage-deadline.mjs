import { readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { repositoryFiles } from "./repository-files.mjs";
import { calleeName, constInitializer, lineOf, memberName, parseSource, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const SHORTEST_REAL_DEADLINE_MS = 1000;

const LOCAL_STORAGE_MODULE = "miniflare";
const deadlineName = /(?:timeout|deadline)(?:Ms)?$/iu;
const calculations = new Map([
  [ts.SyntaxKind.PlusToken, (left, right) => left + right],
  [ts.SyntaxKind.MinusToken, (left, right) => left - right],
  [ts.SyntaxKind.AsteriskToken, (left, right) => left * right],
  [ts.SyntaxKind.SlashToken, (left, right) => left / right],
]);

function readsLocalStorage(file, sources, seen = new Set()) {
  if (seen.has(file) || !sources.has(file)) return false;
  seen.add(file);
  return ts.preProcessFile(sources.get(file)).importedFiles.some(({ fileName }) => fileName === LOCAL_STORAGE_MODULE
    || (fileName.startsWith(".") && readsLocalStorage(path.posix.join(path.posix.dirname(file), fileName), sources, seen)));
}

function shortDeadlines(file, text) {
  const source = parseSource(file, text);
  const checker = singleFileChecker(source);
  const numberOf = (value) => {
    const node = withoutTransparentWrappers(value);
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(checker, node);
      return initializer === null ? Number.NaN : numberOf(initializer);
    }
    const calculate = ts.isBinaryExpression(node) ? calculations.get(node.operatorToken.kind) : undefined;
    return calculate === undefined ? Number.NaN : calculate(numberOf(node.left), numberOf(node.right));
  };
  const deadlineOf = (node) => {
    if (ts.isPropertyAssignment(node) && deadlineName.test(node.name.text ?? "")) return node.initializer;
    if (ts.isShorthandPropertyAssignment(node) && deadlineName.test(node.name.text)) return node.name;
    const isAbortTimer = ts.isCallExpression(node) && memberName(node.expression) === "timeout" && calleeName(node.expression.expression) === "AbortSignal";
    return isAbortTimer ? node.arguments[0] : undefined;
  };
  const found = [];
  walk(source, (node) => {
    const deadline = deadlineOf(node);
    if (deadline !== undefined && numberOf(deadline) < SHORTEST_REAL_DEADLINE_MS) found.push({ line: lineOf(source, node), expression: node.getText(source) });
  });
  return found;
}

export function describeStorageDeadline(file, { line, expression }) {
  return `${file}:${line} が、本物の D1・R2（Miniflare）を使う試験で、時間の上限を ${SHORTEST_REAL_DEADLINE_MS}ms より短くしている（${expression}）。CPU を取り合う CI では、正常な D1・R2 の応答も 100〜200ms を超え、止めたつもりのない側まで時間切れになる（HIRANO-816）。上限は本番と同じ値のままにし、時計を試験の側で進める：時間切れを見るなら t.mock.timers.enable({ apis: ["setTimeout"] }) と tick、時間切れを来させずに結果を見るなら apps/api/tests/helpers/held-set-timeout.mjs の withSetTimeoutHeld を使う（手本は apps/api/tests/ops-observability.test.mjs）。`;
}

export function storageDeadlines(sources) {
  const reaching = [...sources.keys()].filter((file) => !file.startsWith("scripts/") && readsLocalStorage(file, sources));
  const problems = reaching.flatMap((file) => shortDeadlines(file, sources.get(file)).map((found) => describeStorageDeadline(file, found)));
  return { files: reaching.length, problems };
}

export async function checkStorageDeadlines(root) {
  const files = repositoryFiles(root, ["tests/*.mjs", "apps/*/tests/*.mjs", "packages/*/tests/*.mjs", "scripts/*.mjs"]);
  return storageDeadlines(new Map(await Promise.all(files.map(async (file) => [file, await readFile(path.join(root, file), "utf8")]))));
}
