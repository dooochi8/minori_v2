import ts from "typescript";
import { createProjectProgram, repositoryPathOf } from "./typescript-project.mjs";
import { lineOf, resolveAlias, unionMembers, walk } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SCREEN_DIRECTORY = `${PROJECT}/app/`;
const READER_DIRECTORIES = [SCREEN_DIRECTORY, "packages/contracts/src/"];
const COLLECTIONS = new Set(["Set", "ReadonlySet", "Map", "ReadonlyMap"]);

const isFunction = (node) => ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node);
const isUnknown = (type) => (type.flags & ts.TypeFlags.Unknown) !== 0;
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
        for (const property of checker.getPropertiesOfType(member)) visit(checker.getTypeOfSymbol(property), at === "" ? property.name : `${at}.${property.name}`, within);
      }
    }
  };
  visit(answer, "", []);
  return [...positions].sort();
}

function readersIn(checker, sources) {
  const readers = new Map();
  for (const source of sources) {
    walk(source, (node) => {
      if (!isFunction(node) || !node.parameters.some((parameter) => isUnknown(checker.getTypeAtLocation(parameter)))) return;
      const name = nameOf(node);
      if (name !== null) readers.set(checker.getSymbolAtLocation(name), { node, name });
    });
  }
  return readers;
}

const isImported = ({ parent }) => ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);

function unreadOperand(node) {
  if (ts.isTypeOfExpression(node) || ts.isAsExpression(node)) return node.expression;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) return node.right;
  return ts.isCallExpression(node) && node.expression.getText() === "Array.isArray" ? node.arguments[0] : undefined;
}

export function responseReaders({ root, virtualFiles = new Map() }) {
  const program = createProjectProgram(root, PROJECT, virtualFiles);
  const checker = program.getTypeChecker();
  const fileOf = repositoryPathOf(root);
  const sources = program.getSourceFiles().filter((source) => !source.isDeclarationFile && READER_DIRECTORIES.some((directory) => fileOf(source).startsWith(directory)));
  const screens = sources.filter((source) => fileOf(source).startsWith(SCREEN_DIRECTORY));
  const readers = readersIn(checker, sources);
  const readerNodes = new Set([...readers.values()].map(({ node }) => node));
  const insideReader = (node) => ts.findAncestor(node, (ancestor) => readerNodes.has(ancestor)) !== undefined;
  const found = new Map();
  const unnamed = new Map();

  function addReader({ node, name }) {
    const signature = checker.getSignatureFromDeclaration(node);
    const answer = answerOf(checker, signature);
    const closed = closedPositions(checker, answer);
    const tellsOneValue = checker.getTypePredicateOfSignature(signature) !== undefined && !unionMembers(checker.getNonNullableType(answer)).some(isShape);
    const hasAnswer = unionMembers(checker.getNonNullableType(answer)).some((member) => isShape(member) || isLiteral(member));
    if (hasAnswer && !tellsOneValue) found.set(`${fileOf(node.getSourceFile())}#${name.text}`, closed);
  }

  function addUnnamed(node) {
    const operand = unreadOperand(node);
    if (operand === undefined || !isUnknown(checker.getTypeAtLocation(operand))) return;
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
      const reader = readers.get(resolveAlias(checker.getSymbolAtLocation(node), checker));
      if (reader !== undefined && reader.name !== node) addReader(reader);
    });
  }
  return { readers: found, unnamed };
}

function closedValueFindings(reader, found, { closed, readBy }, responses) {
  const decided = Object.keys(closed ?? responses[readBy]?.closed ?? {});
  return [
    ...found.filter((position) => !decided.includes(position)).map((position) => `${reader} の ${position} は決まった一覧の値だが、知らない値の扱いを決めていない`),
    ...decided.filter((position) => !found.includes(position)).map((position) => `${reader} の ${position} は表にあるが、この応答にはもうない`),
  ];
}

export function explainResponseReadings({ readers, unnamed }, { responses, notResponses, readInPlace }) {
  const findings = [];
  for (const [reader, positions] of readers) {
    if (Object.hasOwn(responses, reader)) findings.push(...closedValueFindings(reader, positions, responses[reader], responses));
    else if (!notResponses.has(reader)) findings.push(`${reader} は画面が使う読み取りだが、表にない（決まった一覧の値：${positions.join("、") || "なし"}）`);
  }
  for (const [place, line] of unnamed) {
    if (!readInPlace.has(place)) findings.push(`${place}（${line}行目）は、読み取りの関数を作らずにその場で応答を読んでいる`);
  }
  for (const reader of [...Object.keys(responses), ...notResponses.keys()]) {
    if (!readers.has(reader)) findings.push(`${reader} は表にあるが、画面はもう使っていない`);
  }
  for (const place of readInPlace.keys()) {
    if (!unnamed.has(place)) findings.push(`${place} は表にあるが、もうその場で応答を読んでいない`);
  }
  return findings.map((finding) => `${finding}。知らない値が1つ増えただけで画面全体が読めなくなるのを防ぐため（HIRANO-908・928・939・944）、` +
    "tests/helpers/response-readings.mjs に、読み飛ばすか読めなかったことにするかと、その理由を書く");
}
