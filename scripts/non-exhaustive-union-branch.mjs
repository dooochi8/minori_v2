import ts from "typescript";
import { droppedStandings } from "./dropped-standing.mjs";
import { projectSources } from "./typescript-project.mjs";
import { EQUALITY_OPERATORS, INEQUALITY_OPERATORS, isJoinedBy, isNegation, lineOf, memberName, outermostTransparentWrapper, unionMembers, valueKey, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SOURCE_DIRECTORY = `${PROJECT}/app/`;
const ACCOUNT_STANDINGS = new Set(["unauthorized", "signed_out", "identity_mismatch", "consent_required", "deletion_pending", "maintenance", "update_required", "session_changed"]);
const LIST_METHODS = new Set(["has", "includes", "indexOf"]);
const OPPOSITES = new Map([
  [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken],
  [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken],
  [EQUALITY_OPERATORS, INEQUALITY_OPERATORS],
  [INEQUALITY_OPERATORS, EQUALITY_OPERATORS],
]);
const CHAINS = [
  { joiners: [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken], comparisons: EQUALITY_OPERATORS },
  { joiners: [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken], comparisons: INEQUALITY_OPERATORS },
];

const isStandingSet = (members) => members.length > 1 && members.some((member) => ACCOUNT_STANDINGS.has(member));

function unionReader(checker) {
  const unionParts = (type) => unionMembers(checker.getBaseConstraintOfType(type) ?? type);
  const literalMembers = (type) => unionParts(type).filter((member) => member.isStringLiteral()).map((member) => member.value);

  function propertyTypes(owners, name) {
    return owners.flatMap(unionParts).map((owner) => checker.getPropertyOfType(owner, name))
      .filter((property) => property !== undefined).map((property) => checker.getTypeOfSymbol(property));
  }

  function bindingTypes(declaration) {
    if (ts.isVariableDeclaration(declaration)) return declaration.type === undefined && declaration.initializer ? valueTypes(declaration.initializer) : [checker.getTypeAtLocation(declaration)];
    if (!ts.isBindingElement(declaration) || !ts.isObjectBindingPattern(declaration.parent)) return [];
    const name = declaration.propertyName ?? declaration.name;
    return ts.isIdentifier(name) ? propertyTypes(bindingTypes(declaration.parent.parent), name.text) : [];
  }

  function valueTypes(expression) {
    const target = withoutTransparentWrappers(expression);
    const name = memberName(target);
    const here = checker.getTypeAtLocation(target);
    if (name !== null) return [here, ...propertyTypes(valueTypes(target.expression), name)];
    const symbol = ts.isIdentifier(target) ? checker.getSymbolAtLocation(target) : undefined;
    return symbol === undefined ? [here] : [here, checker.getTypeOfSymbol(symbol), ...(symbol.declarations ?? []).flatMap(bindingTypes)];
  }

  function isStanding(expression) {
    return isStandingSet([...new Set(valueTypes(expression).flatMap(literalMembers))]);
  }

  function comparedMember({ comparison, comparisons }) {
    if (!ts.isBinaryExpression(comparison) || !comparisons.has(comparison.operatorToken.kind)) return null;
    for (const [value, other] of [[comparison.left, comparison.right], [comparison.right, comparison.left]]) {
      const [member, ...rest] = literalMembers(checker.getTypeAtLocation(other));
      if (member !== undefined && rest.length === 0 && isStanding(value)) return { value: valueKey(value), member };
    }
    return null;
  }

  function standingFieldsOf(value, tag, fits) {
    const shapes = [...new Set(valueTypes(value).flatMap(unionParts))].filter((shape) => {
      const property = checker.getPropertyOfType(shape, tag);
      return property !== undefined && literalMembers(checker.getTypeOfSymbol(property)).some(fits);
    });
    const fields = shapes.flatMap((shape) => checker.getPropertiesOfType(shape)).filter(({ name }) => name !== tag)
      .map((property) => [property.name, literalMembers(checker.getTypeOfSymbol(property)).sort()]);
    return [...new Map(fields.filter(([, members]) => isStandingSet(members)))].map(([name, members]) => ({ name, members }));
  }

  return {
    isStanding,
    comparedMember,
    standingFieldsOf,
    remainingMembers: (expression) => literalMembers(checker.getTypeAtLocation(expression)),
    isText: (expression) => unionParts(checker.getNonNullableType(checker.getTypeAtLocation(expression))).every((type) => (type.flags & ts.TypeFlags.StringLike) !== 0),
  };
}

const opposite = ({ joiners, comparisons }) => ({ joiners: joiners.map((joiner) => OPPOSITES.get(joiner)), comparisons: OPPOSITES.get(comparisons) });

function operands(node, chain) {
  const target = withoutTransparentWrappers(node);
  if (isNegation(target)) return operands(target.operand, opposite(chain));
  const level = chain.joiners.findIndex((joiner) => isJoinedBy(target, joiner));
  if (level === -1) return [{ comparison: target, comparisons: chain.comparisons }];
  const nested = { ...chain, joiners: chain.joiners.slice(level) };
  return [target.left, target.right].flatMap((side) => operands(side, nested));
}

function continuesOutside(node, joiner) {
  const outer = outermostTransparentWrapper(node).parent;
  return isNegation(outer) ? continuesOutside(outer, OPPOSITES.get(joiner)) : isJoinedBy(outer, joiner);
}

function chainFindings(node, reader) {
  return CHAINS.filter(({ joiners: [joiner] }) => isJoinedBy(node, joiner) && !continuesOutside(node, joiner)).flatMap((chain) => {
    const compared = operands(node, chain).map(reader.comparedMember).filter((found) => found !== null);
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
  const { checker, sources } = projectSources({ root, project: PROJECT, directory: SOURCE_DIRECTORY, virtualFiles });
  const reader = unionReader(checker);
  const findings = [];
  for (const { file, source } of sources) {
    walk(source, (node) => {
      for (const found of [...chainFindings(node, reader), ...listFindings(node, reader), ...switchFindings(node, reader), ...droppedStandings(node, reader)]) findings.push({ file, line: lineOf(source, node), ...found });
    });
  }
  return { files: sources.map(({ file }) => file), findings };
}

const EXPLANATIONS = {
  "comparison-chain": ({ value, members }) => `${value} の ${members.join("・")} だけを比較の並びでまとめ、残りを既定の扱いへ落としている`,
  "partial-list": ({ value }) => `${value} を一覧（Set・配列など）にあるかどうかで分けていて、すべての値の扱いを決めたかを型で確かめられない`,
  "dropped-standing": ({ value, members, into }) => `${value} を読まずに、${members.join("・")} のどれでも同じ状態 ${into} へ変えている`,
  "open-switch": ({ value, members }) => `${value} の switch に ${members.join("・")} の case がない`,
};

const REMEDIES = {
  "dropped-standing": "理由を新しい状態へ写すか、理由のすべての値を case に書く switch（default なし）で、理由ごとに状態を決める",
};
const EVERY_VALUE = "すべての値を case に書く switch（default なし）か、`{ … } as const satisfies Record<値の型, 扱い>` の表で受ける";

export function explainNonExhaustiveUnionBranch(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    "ログイン切れ・規約の再同意待ち・メンテナンスのような利用者の立場を含む値は、種類が増えたときに違う扱いへ黙って入る（HIRANO-784・HIRANO-790）。" +
    (REMEDIES[found.kind] ?? EVERY_VALUE);
}
