import ts from "typescript";
import { calleeName, isFunctionLike, lineOf, outermostTransparentWrapper, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const CODED_REJECTION_STATUSES = [403, 409, 429];
const CODED = new Set(CODED_REJECTION_STATUSES);
const POSITIVE = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
const NEGATIVE = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const COMPARISONS = new Set([...POSITIVE, ...NEGATIVE]);
const LOOKUP_METHODS = new Set(["find", "findLast", "findIndex", "findLastIndex", "filter", "some", "every"]);
const MEMBERSHIP_METHODS = new Set(["includes", "has"]);
const CODE_NAME = /^(?:code|[a-z][A-Za-z0-9]*Code)$/u;
const CODE_CONSTANT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/u;
const BODY_DISCRIMINATORS = new Set(["code", "state"]);
const CODE_READER = /rejection/iu;
const CODE_CLASSIFIER = /(?:code|state|rejection)/iu;
const AWAITED = [ts.isAwaitExpression];

function keyName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function isBindingName(identifier) {
  const parent = identifier.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) return true;
  if ((ts.isPropertyAssignment(parent) || ts.isBindingElement(parent)) && parent.propertyName === identifier) return true;
  return (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) || ts.isBindingElement(parent)) && parent.name === identifier;
}

function isScopeBoundary(node) {
  return ts.isFunctionLike(node) || ts.isSourceFile(node);
}

function exits(statement) {
  if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement)) return true;
  return ts.isBlock(statement) && statement.statements.length > 0 && exits(statement.statements.at(-1));
}

function finding(source, node, kind, status = null) {
  return { line: lineOf(source, node), kind, status };
}

function statusReader(source) {
  const checker = singleFileChecker(source);

  function declarationOf(identifier) {
    return checker.getSymbolAtLocation(identifier)?.valueDeclaration ?? null;
  }

  function initializerOf(identifier) {
    const declaration = declarationOf(identifier);
    return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer ? withoutTransparentWrappers(declaration.initializer) : null;
  }

  function constInitializer(identifier) {
    const declaration = declarationOf(identifier);
    return declaration && ts.isVariableDeclaration(declaration) && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const ? initializerOf(identifier) : null;
  }

  function isStatusExpression(node) {
    const target = withoutTransparentWrappers(node);
    if (!target) return false;
    if (ts.isCallExpression(target) && calleeName(target.expression) === "Number" && target.arguments.length === 1) return isStatusExpression(target.arguments[0]);
    if (ts.isPropertyAccessExpression(target)) return target.name.text === "status";
    if (ts.isElementAccessExpression(target)) return ts.isStringLiteralLike(target.argumentExpression) && target.argumentExpression.text === "status";
    if (!ts.isIdentifier(target)) return false;
    if (target.text === "status") return true;
    const declaration = declarationOf(target);
    if (declaration && ts.isBindingElement(declaration)) return keyName(declaration.propertyName ?? declaration.name) === "status";
    const initializer = initializerOf(target);
    return initializer !== null && initializer !== target && isStatusExpression(initializer);
  }

  function statusLiteral(node) {
    const target = withoutTransparentWrappers(node);
    if (!target) return null;
    if (ts.isNumericLiteral(target)) return Number(target.text);
    const initializer = ts.isIdentifier(target) ? constInitializer(target) : null;
    return initializer && ts.isNumericLiteral(initializer) ? Number(initializer.text) : null;
  }

  function comparison(target) {
    if (!ts.isBinaryExpression(target) || !COMPARISONS.has(target.operatorToken.kind)) return null;
    const literal = isStatusExpression(target.left) ? target.right : isStatusExpression(target.right) ? target.left : null;
    const status = literal ? statusLiteral(literal) : null;
    return status === null ? null : { statuses: [status], negated: NEGATIVE.has(target.operatorToken.kind) };
  }

  function membership(target) {
    if (!ts.isCallExpression(target) || !ts.isPropertyAccessExpression(target.expression)) return null;
    if (!MEMBERSHIP_METHODS.has(target.expression.name.text) || target.arguments.length !== 1 || !isStatusExpression(target.arguments[0])) return null;
    let list = withoutTransparentWrappers(target.expression.expression);
    if (list && ts.isIdentifier(list)) list = constInitializer(list);
    if (list && ts.isNewExpression(list) && calleeName(list.expression) === "Set") list = withoutTransparentWrappers(list.arguments?.[0]);
    if (!list || !ts.isArrayLiteralExpression(list)) return null;
    const statuses = list.elements.map((element) => statusLiteral(element)).filter((status) => status !== null);
    return statuses.length === 0 ? null : { statuses, negated: false };
  }

  function statusTest(node) {
    const target = withoutTransparentWrappers(node);
    return target ? comparison(target) ?? membership(target) : null;
  }

  function codeBoundToStatus(identifier) {
    const initializer = initializerOf(identifier);
    if (!initializer || !ts.isConditionalExpression(initializer) || codeDecisions(initializer.whenFalse).length > 0) return null;
    const test = statusTest(initializer.condition);
    return test && !test.negated ? test.statuses : null;
  }

  return { source, isStatusExpression, statusLiteral, statusTest, codeBoundToStatus };
}

function isCodeValue(node) {
  if (ts.isIdentifier(node)) return CODE_NAME.test(node.text) && !isBindingName(node);
  if (ts.isPropertyAccessExpression(node)) return BODY_DISCRIMINATORS.has(node.name.text);
  if (ts.isElementAccessExpression(node)) return ts.isStringLiteralLike(node.argumentExpression) && BODY_DISCRIMINATORS.has(node.argumentExpression.text);
  return ts.isCallExpression(node) && CODE_READER.test(calleeName(node.expression) ?? "");
}

function decides(node) {
  const value = outermostTransparentWrapper(node, AWAITED);
  const parent = value.parent;
  if (ts.isBinaryExpression(parent)) return COMPARISONS.has(parent.operatorToken.kind);
  if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === value;
  if (ts.isCallExpression(parent)) return parent.arguments.includes(value) && CODE_CLASSIFIER.test(calleeName(parent.expression) ?? "");
  return ts.isSwitchStatement(parent) || ts.isCaseClause(parent);
}

function codeDecisions(root) {
  const found = [];
  if (root) walk(root, (node) => { if (isCodeValue(node) && decides(node)) found.push(node); });
  return found;
}

function boundTo(reader, node, status) {
  return ts.isIdentifier(node) ? reader.codeBoundToStatus(node)?.includes(status) : undefined;
}

function regionDecidesByCode(reader, region, status) {
  const value = withoutTransparentWrappers(region, AWAITED);
  if (value && ts.isExpression(value) && isCodeValue(value)) return true;
  return codeDecisions(region).some((node) => boundTo(reader, node, status) ?? true);
}

function positivelyTests(reader, condition, status) {
  let found = false;
  walk(condition, (node) => {
    const test = reader.statusTest(node);
    if (test && !test.negated && test.statuses.includes(status)) found = true;
  });
  return found;
}

function conditionDispatchesCodeFor(reader, condition, status) {
  const decisions = codeDecisions(condition);
  return decisions.some((node) => boundTo(reader, node, status) === true) || (decisions.length > 0 && positivelyTests(reader, condition, status));
}

function followingStatements(statement) {
  const block = statement.parent;
  if (!ts.isBlock(block) && !ts.isSourceFile(block) && !ts.isCaseClause(block) && !ts.isDefaultClause(block)) return [];
  return block.statements.slice(block.statements.indexOf(statement) + 1);
}

function decisionRegions(test, negated) {
  let child = test;
  for (let parent = test.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isParenthesizedExpression(parent)) continue;
    if (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) return decisionRegions(parent, !negated);
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.BarBarToken && !negated) continue;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      if (negated) continue;
      return parent.left === child ? [parent.right, ...decisionRegions(parent, false)] : decisionRegions(parent, false);
    }
    if (ts.isConditionalExpression(parent) && parent.condition === child) return [negated ? parent.whenFalse : parent.whenTrue];
    if (ts.isIfStatement(parent) && parent.expression === child) {
      if (!negated) return [parent.thenStatement];
      if (parent.elseStatement) return [parent.elseStatement];
      return exits(parent.thenStatement) ? followingStatements(parent) : [];
    }
    return [];
  }
  return [];
}

function guardedByCodeCheckFor(reader, decision, status) {
  let child = decision;
  for (let parent = decision.parent; parent && !isScopeBoundary(parent); child = parent, parent = parent.parent) {
    if (ts.isConditionalExpression(parent) && parent.whenFalse === child && conditionDispatchesCodeFor(reader, parent.condition, status)) return true;
    if (ts.isIfStatement(parent) && parent.elseStatement === child && conditionDispatchesCodeFor(reader, parent.expression, status)) return true;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.right === child && codeDecisions(parent.left).length > 0) return true;
    if (ts.isBlock(parent) || ts.isCaseClause(parent) || ts.isDefaultClause(parent)) {
      const earlier = parent.statements.slice(0, Math.max(parent.statements.indexOf(child), 0));
      if (earlier.some((statement) => ts.isIfStatement(statement) && conditionDispatchesCodeFor(reader, statement.expression, status))) return true;
    }
  }
  return false;
}

function decidedByCode(reader, decision, regions, status) {
  return regions.some((region) => regionDecidesByCode(reader, region, status)) || guardedByCodeCheckFor(reader, decision, status);
}

function statusBranches(reader, node) {
  const test = withoutTransparentWrappers(node) === node ? reader.statusTest(node) : null;
  if (!test) return [];
  const regions = decisionRegions(node, test.negated);
  return test.statuses
    .filter((status) => CODED.has(status) && regions.length > 0 && !decidedByCode(reader, node, regions, status))
    .map((status) => finding(reader.source, node, "status-branch", status));
}

function fallthroughStatements(clause) {
  const clauses = clause.parent.clauses;
  const start = clauses.indexOf(clause);
  const end = clauses.findIndex((candidate, index) => index >= start && candidate.statements.length > 0);
  return clauses.slice(start, end === -1 ? clauses.length : end + 1).flatMap((candidate) => [...candidate.statements]);
}

function caseBranches(reader, node) {
  if (!ts.isCaseClause(node)) return [];
  const switchStatement = node.parent.parent;
  if (!reader.isStatusExpression(switchStatement.expression)) return [];
  const status = reader.statusLiteral(node.expression);
  if (!CODED.has(status) || decidedByCode(reader, node, fallthroughStatements(node), status)) return [];
  return [finding(reader.source, node, "status-branch", status)];
}

function statusOnlyLookups(reader, node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || !LOOKUP_METHODS.has(node.expression.name.text)) return [];
  const callback = node.arguments[0];
  if (!callback || !isFunctionLike(callback) || !callback.body) return [];
  let comparesStatuses = false;
  walk(callback.body, (inner) => {
    if (ts.isBinaryExpression(inner) && POSITIVE.has(inner.operatorToken.kind) && reader.isStatusExpression(inner.left) && reader.isStatusExpression(inner.right)) comparesStatuses = true;
  });
  if (!comparesStatuses || codeDecisions(callback.body).length > 0) return [];
  return [finding(reader.source, node, "status-only-lookup")];
}

function keyStatus(reader, name) {
  if (ts.isComputedPropertyName(name)) return reader.statusLiteral(name.expression);
  const text = keyName(name);
  return text !== null && /^\d{3}$/u.test(text) ? Number(text) : null;
}

function isCodeKey(name) {
  if (!name) return false;
  if (!ts.isComputedPropertyName(name)) return CODE_CONSTANT.test(keyName(name) ?? "");
  const key = withoutTransparentWrappers(name.expression);
  return Boolean(key && ts.isIdentifier(key) && key.text.endsWith("_CODE"));
}

function isCodeKeyedTable(value) {
  return Boolean(value && ts.isObjectLiteralExpression(value) && value.properties.length > 0 && value.properties.every((property) => isCodeKey(property.name)));
}

function hasCode(row) {
  return row.properties.some((property) => {
    if (!property.name || keyName(property.name) !== "code") return false;
    if (ts.isShorthandPropertyAssignment(property)) return true;
    const value = ts.isPropertyAssignment(property) ? withoutTransparentWrappers(property.initializer) : null;
    return value !== null && value.kind !== ts.SyntaxKind.NullKeyword && !(ts.isIdentifier(value) && value.text === "undefined");
  });
}

function objectTableFindings(reader, node) {
  const findings = node.properties
    .filter((property) => ts.isPropertyAssignment(property) && CODED.has(keyStatus(reader, property.name)) && !isCodeKeyedTable(withoutTransparentWrappers(property.initializer)))
    .map((property) => finding(reader.source, property, "status-keyed-table", keyStatus(reader, property.name)));
  const statusProperty = node.properties.find((property) => ts.isPropertyAssignment(property) && keyName(property.name) === "status" && CODED.has(reader.statusLiteral(property.initializer)));
  if (statusProperty && !hasCode(node) && ts.isArrayLiteralExpression(outermostTransparentWrapper(node).parent)) {
    findings.push(finding(reader.source, statusProperty, "status-only-row", reader.statusLiteral(statusProperty.initializer)));
  }
  return findings;
}

function mapTableFindings(reader, node) {
  const entries = withoutTransparentWrappers(node.arguments?.[0]);
  if (!entries || !ts.isArrayLiteralExpression(entries)) return [];
  return entries.elements
    .map((entry) => withoutTransparentWrappers(entry))
    .filter((pair) => pair && ts.isArrayLiteralExpression(pair) && CODED.has(reader.statusLiteral(pair.elements[0])))
    .map((pair) => finding(reader.source, pair, "status-keyed-table", reader.statusLiteral(pair.elements[0])));
}

function tableFindings(reader, node) {
  if (ts.isObjectLiteralExpression(node)) return objectTableFindings(reader, node);
  if (ts.isNewExpression(node) && calleeName(node.expression) === "Map") return mapTableFindings(reader, node);
  return [];
}

export function statusOnlyErrorMappings(fileName, sourceText) {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind);
  const reader = statusReader(source);
  const findings = [];
  walk(source, (node) => {
    findings.push(...statusBranches(reader, node), ...caseBranches(reader, node), ...statusOnlyLookups(reader, node), ...tableFindings(reader, node));
  });
  return findings.map((found) => ({ file: fileName, ...found }));
}

const EXPLANATIONS = {
  "status-branch": (found) => `status ${found.status} だけで扱いを決めている`,
  "status-only-lookup": () => "拒否の表を status だけで引いている（同じ status の行が複数あると先頭の行に寄る）",
  "status-keyed-table": (found) => `status ${found.status} を鍵にした表で扱いを決めている`,
  "status-only-row": (found) => `status ${found.status} の表の行に code がない`,
};

export function explainStatusOnlyErrorMapping(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    `API は ${CODED_REJECTION_STATUSES.join("・")} を複数の code で返す（例: 同意の門の後ろの /api/v1 の 403 は CONSENT_REQUIRED、受付の 403 は AI_FEATURE_SUSPENDED・EXTERNAL_AI_CONSENT_REQUIRED・ORGANIZATION_AI_KEY_UNAVAILABLE）。` +
    "本文の code を readRejectionCode（apps/client/app/api-mutation.ts）で読み、その status の分岐の中で code ごとに扱いを分ける。残りを status で受ける前に、その API がその status で返す code をすべて確かめる";
}
