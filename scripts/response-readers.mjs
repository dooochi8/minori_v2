import ts from "typescript";
import { createProjectProgram, repositoryPathOf } from "./typescript-project.mjs";
import { lineOf, resolveAlias, unionMembers, walk } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SCREEN_DIRECTORY = `${PROJECT}/app/`;
const READER_DIRECTORIES = [SCREEN_DIRECTORY, "packages/contracts/src/"];
const COLLECTIONS = new Set(["Set", "ReadonlySet", "Map", "ReadonlyMap"]);

const isFunction = (node) => ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node);
const isUnknown = (type) => (type.flags & ts.TypeFlags.Unknown) !== 0;
const holdsUnknown = (type, checker) => isUnknown(type) || (isShape(type) && checker.getIndexInfosOfType(type).some(({ type: entry }) => isUnknown(entry)));
const isLiteral = (type) => type.isStringLiteral() || type.isNumberLiteral();
const isShape = (type) => (type.flags & ts.TypeFlags.Object) !== 0 || type.isIntersection();

function nameOf(fn) {
  const name = fn.name ?? (ts.isVariableDeclaration(fn.parent) || ts.isPropertyAssignment(fn.parent) ? fn.parent.name : undefined);
  return name !== undefined && ts.isIdentifier(name) ? name : null;
}

function answerOf(checker, signature) {
  const answer = checker.getReturnTypeOfSignature(signature);
  return checker.getTypePredicateOfSignature(signature)?.type ?? checker.getAwaitedType(answer) ?? answer;
}

function closedPositions(checker, answer) {
  const positions = new Set();
  const visit = (type, at, parents) => {
    const members = unionMembers(checker.getNonNullableType(type));
    if (members.some(isLiteral)) positions.add(at);
    for (const member of members.filter((candidate) => isShape(candidate) && !parents.includes(candidate))) {
      const within = [...parents, member];
      if (checker.isArrayType(member) || checker.isTupleType(member) || COLLECTIONS.has(member.symbol?.name)) {
        for (const entry of checker.getTypeArguments(member)) visit(entry, `${at}[]`, within);
      } else {
        for (const { type: entry } of checker.getIndexInfosOfType(member)) visit(entry, `${at}{}`, within);
        for (const property of checker.getPropertiesOfType(member)) visit(checker.getTypeOfSymbol(property), at === "" ? property.name : `${at}.${property.name}`, within);
      }
    }
  };
  visit(answer, "", []);
  return [...positions].sort();
}

function readersIn(checker, sources, screens) {
  const readers = new Map();
  for (const source of sources) {
    const isSent = screens.includes(source) ? isUnknown : (type) => holdsUnknown(type, checker);
    walk(source, (node) => {
      if (!isFunction(node) || !node.parameters.some((parameter) => isSent(checker.getTypeAtLocation(parameter)))) return;
      const name = nameOf(node);
      if (name !== null) readers.set(checker.getSymbolAtLocation(name).valueDeclaration, { node, name, ...readingOf(checker, node) });
    });
  }
  return readers;
}

const isImported = ({ parent }) => ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);

function readingOf(checker, node) {
  const signature = checker.getSignatureFromDeclaration(node);
  const predicate = checker.getTypePredicateOfSignature(signature);
  const members = unionMembers(checker.getNonNullableType(answerOf(checker, signature)));
  const hasShape = members.some(isShape);
  const answersValue = hasShape || members.some(isLiteral);
  return { isReader: answersValue && (hasShape || predicate === undefined), isGuarded: answersValue || predicate !== undefined };
}

const isProperty = (node) => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

function unreadOperand(node) {
  if (ts.isTypeOfExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) return node.expression;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) return node.right;
  return ts.isCallExpression(node) && node.expression.getText() === "Array.isArray" ? node.arguments[0] : undefined;
}

function readsUndeclaredProperty(checker, node) {
  if (isProperty(node)) return checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression) === undefined && isUnknown(checker.getTypeAtLocation(node));
  return ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && isUnknown(checker.getTypeAtLocation(node)) &&
    checker.getTypeAtLocation(node.parent).getProperty((node.propertyName ?? node.name).getText()) === undefined;
}

function readsAnyBody(checker, node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "json") return false;
  const owner = checker.getSymbolAtLocation(node.expression.name)?.parent?.name;
  return owner === "Body" || owner === "Response";
}

export function responseReaders({ root, virtualFiles = new Map() }) {
  const program = createProjectProgram(root, PROJECT, virtualFiles);
  const checker = program.getTypeChecker();
  const fileOf = repositoryPathOf(root);
  const sources = program.getSourceFiles().filter((source) => !source.isDeclarationFile && READER_DIRECTORIES.some((directory) => fileOf(source).startsWith(directory)));
  const screens = sources.filter((source) => fileOf(source).startsWith(SCREEN_DIRECTORY));
  const readers = readersIn(checker, sources, screens);
  const readerNodes = new Set([...readers.values()].filter(({ isGuarded }) => isGuarded).map(({ node }) => node));
  const insideReader = (node) => ts.findAncestor(node, (ancestor) => readerNodes.has(ancestor)) !== undefined;
  const found = new Map();
  const unnamed = new Map();

  function addReader({ node, name, isReader }) {
    if (isReader) found.set(`${fileOf(node.getSourceFile())}#${name.text}`, closedPositions(checker, answerOf(checker, checker.getSignatureFromDeclaration(node))));
  }

  function addUnnamed(node) {
    const operand = unreadOperand(node);
    if (!(operand !== undefined && isUnknown(checker.getTypeAtLocation(operand))) && !readsUndeclaredProperty(checker, node) && !readsAnyBody(checker, node)) return;
    const fn = ts.findAncestor(node, (ancestor) => isFunction(ancestor) && nameOf(ancestor) !== null);
    const source = node.getSourceFile();
    const key = `${fileOf(source)}#${fn === undefined ? "" : nameOf(fn).text}`;
    if (!unnamed.has(key)) unnamed.set(key, lineOf(source, node));
  }

  for (const source of screens) {
    walk(source, (node) => {
      if (insideReader(node)) return;
      addUnnamed(node);
      if (!ts.isIdentifier(node) || isImported(node)) return;
      const reader = readers.get(resolveAlias(checker.getSymbolAtLocation(node), checker)?.valueDeclaration);
      if (reader !== undefined && reader.name !== node) addReader(reader);
    });
  }
  return { readers: found, unnamed };
}

const TABLE = "tests/helpers/response-readings.mjs";
const DECIDE = `${TABLE} の RESPONSES に、知らない値を読み飛ばすか、読めなかったことにするかと、その理由を書く（知らない値が1つ増えただけで画面全体が読めなくなるのを防ぐため。HIRANO-908・928・939・944）`;
const ADD_READER = `${DECIDE}。API の応答を読む関数でなければ、OTHER_READERS に理由と一緒に足す`;
const NAME_READER = `unknown を受けて、読んだ値か null を返す名前のある関数に分け、${DECIDE}。API の応答でないか、決まった一覧の値を使わないなら、READ_IN_PLACE に理由と一緒に足す`;
const REMOVE = `${TABLE} のその行を消す`;

function closedValueFindings(reader, found, { closed, readBy }, responses) {
  const decided = Object.keys(closed ?? responses[readBy]?.closed ?? {});
  return [
    ...found.filter((position) => !decided.includes(position)).map((position) => `${reader} の ${position} は決まった一覧の値だが、知らない値の扱いを決めていない。${DECIDE}`),
    ...decided.filter((position) => !found.includes(position)).map((position) => `${reader} の ${position} は表にあるが、この応答にはもうない。${REMOVE}`),
  ];
}

export function explainResponseReadings({ readers, unnamed }, { responses, notResponses, readInPlace }) {
  const findings = [];
  for (const [reader, positions] of readers) {
    if (Object.hasOwn(responses, reader)) findings.push(...closedValueFindings(reader, positions, responses[reader], responses));
    else if (!notResponses.has(reader)) findings.push(`${reader} は画面が使う読み取りだが、表にない（決まった一覧の値：${positions.join("、") || "なし"}）。${ADD_READER}`);
  }
  for (const [place, line] of unnamed) {
    if (!readInPlace.has(place)) findings.push(`${place}（${line}行目）は、読み取りの関数を作らずにその場で応答を読んでいる。${NAME_READER}`);
  }
  for (const reader of [...Object.keys(responses), ...notResponses.keys()]) {
    if (!readers.has(reader)) findings.push(`${reader} は表にあるが、画面はもう使っていない。${REMOVE}`);
  }
  for (const place of readInPlace.keys()) {
    if (!unnamed.has(place)) findings.push(`${place} は表にあるが、もうその場で応答を読んでいない。${REMOVE}`);
  }
  return findings;
}
