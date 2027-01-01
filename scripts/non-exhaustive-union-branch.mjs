import path from "node:path";
import ts from "typescript";
import { createProjectProgram } from "./typescript-project.mjs";
import { EQUALITY_OPERATORS, INEQUALITY_OPERATORS, lineOf, memberName, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SOURCE_DIRECTORY = `${PROJECT}/app/`;
const ACCOUNT_STANDINGS = new Set(["unauthorized", "signed_out", "identity_mismatch", "consent_required", "deletion_pending", "maintenance", "update_required"]);
const LIST_METHODS = new Set(["has", "includes", "indexOf"]);
const CHAINS = [
  { joiner: ts.SyntaxKind.BarBarToken, comparisons: EQUALITY_OPERATORS },
  { joiner: ts.SyntaxKind.AmpersandAmpersandToken, comparisons: INEQUALITY_OPERATORS },
];

function literalMembers(type) {
  const members = type.isUnion() ? type.types : [type];
  return members.filter((member) => member.isStringLiteral()).map((member) => member.value);
}

function unionReader(checker) {
  function declaredType(expression) {
    const target = withoutTransparentWrappers(expression);
    const name = memberName(target);
    if (name !== null) {
      const property = checker.getPropertyOfType(checker.getNonNullableType(declaredType(target.expression)), name);
      return property ? checker.getTypeOfSymbol(property) : checker.getTypeAtLocation(target);
    }
    const symbol = ts.isIdentifier(target) ? checker.getSymbolAtLocation(target) : undefined;
    return symbol ? checker.getTypeOfSymbol(symbol) : checker.getTypeAtLocation(target);
  }

  function isStanding(expression) {
    const members = literalMembers(declaredType(expression));
    return members.length > 1 && members.some((member) => ACCOUNT_STANDINGS.has(member));
  }

  function comparedMember(node, operators) {
    const comparison = withoutTransparentWrappers(node);
    if (!ts.isBinaryExpression(comparison) || !operators.has(comparison.operatorToken.kind)) return null;
    for (const [value, other] of [[comparison.left, comparison.right], [comparison.right, comparison.left]]) {
      const [member, ...rest] = literalMembers(checker.getTypeAtLocation(other));
      if (member !== undefined && rest.length === 0 && isStanding(value)) return { value: valueKey(value), member };
    }
    return null;
  }

  return { isStanding, comparedMember, remainingMembers: (expression) => literalMembers(checker.getTypeAtLocation(expression)) };
}

function valueKey(expression) {
  const target = withoutTransparentWrappers(expression);
  const name = memberName(target);
  return name === null ? target.getText() : `${valueKey(target.expression)}.${name}`;
}

const isJoinedBy = (node, joiner) => ts.isBinaryExpression(node) && node.operatorToken.kind === joiner;

function operands(node, joiner) {
  const target = withoutTransparentWrappers(node);
  return isJoinedBy(target, joiner) ? [...operands(target.left, joiner), ...operands(target.right, joiner)] : [target];
}

function isInsideChain(node, joiner) {
  let parent = node.parent;
  while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
  return isJoinedBy(parent, joiner);
}

function chainFindings(node, reader) {
  return CHAINS.filter(({ joiner }) => isJoinedBy(node, joiner) && !isInsideChain(node, joiner)).flatMap(({ joiner, comparisons }) => {
    const compared = operands(node, joiner).map((operand) => reader.comparedMember(operand, comparisons)).filter((found) => found !== null);
    return [...Map.groupBy(compared, ({ value }) => value)]
      .map(([value, hits]) => ({ value, members: [...new Set(hits.map(({ member }) => member))] }))
      .filter(({ members }) => members.length > 1)
      .map((found) => ({ kind: "comparison-chain", ...found }));
  });
}

function listFindings(node, reader) {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return [];
  const method = memberName(withoutTransparentWrappers(node.expression));
  return LIST_METHODS.has(method) && reader.isStanding(node.arguments[0]) ? [{ kind: "partial-list", value: valueKey(node.arguments[0]), members: [] }] : [];
}

function switchFindings(node, reader) {
  if (!ts.isSwitchStatement(node) || !reader.isStanding(node.expression)) return [];
  const listed = new Set(node.caseBlock.clauses.filter(ts.isCaseClause).flatMap((clause) => reader.remainingMembers(clause.expression)));
  const unlisted = reader.remainingMembers(node.expression).filter((member) => !listed.has(member)).sort();
  return unlisted.length === 0 ? [] : [{ kind: "open-switch", value: valueKey(node.expression), members: unlisted }];
}

export function nonExhaustiveUnionBranches({ root, virtualFiles = new Map() }) {
  const program = createProjectProgram(root, PROJECT, virtualFiles);
  const reader = unionReader(program.getTypeChecker());
  const files = [];
  const findings = [];
  for (const source of program.getSourceFiles()) {
    const file = path.relative(root, source.fileName).split(path.sep).join("/");
    if (!file.startsWith(SOURCE_DIRECTORY) || source.isDeclarationFile) continue;
    files.push(file);
    walk(source, (node) => {
      for (const found of [...chainFindings(node, reader), ...listFindings(node, reader), ...switchFindings(node, reader)]) findings.push({ file, line: lineOf(source, node), ...found });
    });
  }
  return { files, findings };
}

const EXPLANATIONS = {
  "comparison-chain": ({ value, members }) => `${value} の ${members.join("・")} だけを比較の並びでまとめ、残りを既定の扱いへ落としている`,
  "partial-list": ({ value }) => `${value} を一部の値だけの一覧（Set・配列）で分け、残りを既定の扱いへ落としている`,
  "open-switch": ({ value, members }) => `${value} の switch に ${members.join("・")} の case がない`,
};

export function explainNonExhaustiveUnionBranch(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    "ログイン切れ・規約の再同意待ち・メンテナンスのような利用者の立場を含む値は、種類が増えたときに違う扱いへ黙って入る（HIRANO-784・HIRANO-790）。" +
    "すべての値を case に書く switch（default なし）か、`{ … } as const satisfies Record<値の型, 扱い>` の表で受ける";
}
