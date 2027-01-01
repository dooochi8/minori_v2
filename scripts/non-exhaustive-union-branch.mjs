import path from "node:path";
import ts from "typescript";
import { createProjectProgram } from "./typescript-project.mjs";
import { EQUALITY_OPERATORS, INEQUALITY_OPERATORS, lineOf, memberName, outermostTransparentWrapper, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SOURCE_DIRECTORY = `${PROJECT}/app/`;
const ACCOUNT_STANDINGS = new Set(["unauthorized", "signed_out", "identity_mismatch", "consent_required", "deletion_pending", "maintenance", "update_required", "session_changed"]);
const LIST_METHODS = new Set(["has", "includes", "indexOf"]);
const CHAINS = [
  { joiner: ts.SyntaxKind.BarBarToken, inner: ts.SyntaxKind.AmpersandAmpersandToken, comparisons: EQUALITY_OPERATORS, negated: INEQUALITY_OPERATORS },
  { joiner: ts.SyntaxKind.AmpersandAmpersandToken, inner: ts.SyntaxKind.BarBarToken, comparisons: INEQUALITY_OPERATORS, negated: EQUALITY_OPERATORS },
];

const unionMembers = (type) => (type.isUnion() ? type.types : [type]);

function unionReader(checker) {
  const literalMembers = (type) => unionMembers(checker.getBaseConstraintOfType(type) ?? type).filter((member) => member.isStringLiteral()).map((member) => member.value);

  function declaredTypes(expression) {
    const target = withoutTransparentWrappers(expression);
    const name = memberName(target);
    if (name === null) {
      const symbol = ts.isIdentifier(target) ? checker.getSymbolAtLocation(target) : undefined;
      return [symbol ? checker.getTypeOfSymbol(symbol) : checker.getTypeAtLocation(target)];
    }
    const owners = declaredTypes(target.expression).flatMap((type) => unionMembers(checker.getBaseConstraintOfType(type) ?? type));
    const properties = owners.map((owner) => checker.getPropertyOfType(owner, name)).filter((property) => property !== undefined);
    return properties.length === 0 ? [checker.getTypeAtLocation(target)] : properties.map((property) => checker.getTypeOfSymbol(property));
  }

  function isStanding(expression) {
    const members = new Set(declaredTypes(expression).flatMap(literalMembers));
    return members.size > 1 && [...members].some((member) => ACCOUNT_STANDINGS.has(member));
  }

  function comparedMember(node, { comparisons, negated }) {
    const comparison = withoutTransparentWrappers(node);
    if (ts.isPrefixUnaryExpression(comparison) && comparison.operator === ts.SyntaxKind.ExclamationToken) {
      return comparedMember(comparison.operand, { comparisons: negated, negated: comparisons });
    }
    if (!ts.isBinaryExpression(comparison) || !comparisons.has(comparison.operatorToken.kind)) return null;
    for (const [value, other] of [[comparison.left, comparison.right], [comparison.right, comparison.left]]) {
      const [member, ...rest] = literalMembers(checker.getTypeAtLocation(other));
      if (member !== undefined && rest.length === 0 && isStanding(value)) return { value: valueKey(value), member };
    }
    return null;
  }

  return {
    isStanding,
    comparedMember,
    remainingMembers: (expression) => literalMembers(checker.getTypeAtLocation(expression)),
    isText: (expression) => unionMembers(checker.getTypeAtLocation(expression)).some((type) => (type.flags & ts.TypeFlags.StringLike) !== 0),
  };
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

function chainFindings(node, reader) {
  return CHAINS.filter(({ joiner }) => isJoinedBy(node, joiner) && !isJoinedBy(outermostTransparentWrapper(node).parent, joiner)).flatMap((chain) => {
    const compared = operands(node, chain.joiner).flatMap((operand) => operands(operand, chain.inner))
      .map((operand) => reader.comparedMember(operand, chain)).filter((found) => found !== null);
    return [...Map.groupBy(compared, ({ value }) => value)]
      .map(([value, hits]) => ({ value, members: [...new Set(hits.map(({ member }) => member))] }))
      .filter(({ members }) => members.length > 1)
      .map((found) => ({ kind: "comparison-chain", ...found }));
  });
}

function listFindings(node, reader) {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return [];
  const callee = withoutTransparentWrappers(node.expression);
  const [value] = node.arguments;
  return LIST_METHODS.has(memberName(callee)) && reader.isStanding(value) && !reader.isText(callee.expression) ? [{ kind: "partial-list", value: valueKey(value), members: [] }] : [];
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
  "partial-list": ({ value }) => `${value} を一覧（Set・配列など）にあるかどうかで分けていて、すべての値の扱いを決めたかを型で確かめられない`,
  "open-switch": ({ value, members }) => `${value} の switch に ${members.join("・")} の case がない`,
};

export function explainNonExhaustiveUnionBranch(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    "ログイン切れ・規約の再同意待ち・メンテナンスのような利用者の立場を含む値は、種類が増えたときに違う扱いへ黙って入る（HIRANO-784・HIRANO-790）。" +
    "すべての値を case に書く switch（default なし）か、`{ … } as const satisfies Record<値の型, 扱い>` の表で受ける";
}
