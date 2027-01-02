import ts from "typescript";
import { createProjectProgram, repositoryPathOf } from "./typescript-project.mjs";
import { calleeName, lineOf, unionMembers, walk } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SOURCE_DIRECTORY = `${PROJECT}/app/`;
const STATE_HOLDERS = new Map([["useState", "0"], ["useReducer", "0"], ["useHandlerState", "value"], ["useKeyedState", "state"]]);

const isNullish = (type) => (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;

function flagReader(checker) {
  const literalKind = (type) => {
    const kind = checker.getPropertyOfType(type, "kind");
    return kind !== undefined && unionMembers(checker.getTypeOfSymbol(kind)).every((member) => member.isStringLiteral());
  };

  function taggedShapes(type) {
    const shapes = unionMembers(checker.getNonNullableType(type));
    return shapes.length > 1 && shapes.every(literalKind) ? shapes : [];
  }

  function heldShapes(call) {
    const held = STATE_HOLDERS.get(calleeName(call.expression) ?? "");
    const value = held === undefined ? undefined : checker.getPropertyOfType(checker.getTypeAtLocation(call), held);
    return value === undefined ? [] : unionMembers(checker.getNonNullableType(checker.getTypeOfSymbol(value)));
  }

  function flagOf(property) {
    const declaration = property.declarations?.[0];
    const values = unionMembers(checker.getTypeOfSymbol(property)).filter((member) => !isNullish(member));
    if (declaration === undefined || values.length === 0 || !values.every((member) => (member.flags & ts.TypeFlags.BooleanLiteral) !== 0)) return null;
    const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
    return optional || values.length > 1 ? { name: ts.getNameOfDeclaration(declaration).getText(), declaration, optional } : null;
  }

  return {
    shapesAt(node) {
      if (ts.isTypeAliasDeclaration(node) || ts.isUnionTypeNode(node)) return taggedShapes(checker.getTypeAtLocation(node));
      return ts.isCallExpression(node) ? heldShapes(node) : [];
    },
    flagsOf: (shape) => checker.getPropertiesOfType(shape).map(flagOf).filter((flag) => flag !== null),
  };
}

function shapeFindings(flags) {
  const optional = flags.filter((flag) => flag.optional).map((flag) => ({ kind: "optional-flag", at: flag.declaration, flags: [flag.name] }));
  return flags.length > 1 ? [...optional, { kind: "parallel-flags", at: flags[0].declaration, flags: flags.map(({ name }) => name) }] : optional;
}

export function overlappingStateFlags({ root, virtualFiles = new Map() }) {
  const program = createProjectProgram(root, PROJECT, virtualFiles);
  const reader = flagReader(program.getTypeChecker());
  const fileOf = repositoryPathOf(root);
  const files = [];
  const findings = new Map();
  for (const source of program.getSourceFiles()) {
    const file = fileOf(source);
    if (!file.startsWith(SOURCE_DIRECTORY) || source.isDeclarationFile) continue;
    files.push(file);
    walk(source, (node) => {
      for (const { at, ...found } of reader.shapesAt(node).flatMap((shape) => shapeFindings(reader.flagsOf(shape)))) {
        const declaredIn = at.getSourceFile();
        const finding = { file: fileOf(declaredIn), line: lineOf(declaredIn, at), ...found };
        if (finding.file.startsWith(SOURCE_DIRECTORY)) findings.set(JSON.stringify(finding), finding);
      }
    });
  }
  return { files, findings: [...findings.values()] };
}

const EXPLANATIONS = {
  "parallel-flags": ({ flags }) => `1つの状態の形に、真偽値の ${flags.join("・")} が並んでいる`,
  "optional-flag": ({ flags }) => `状態の形に、省略できる印 ${flags.join("・")} がある`,
};

export function explainOverlappingStateFlags(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    "「保存中」と「失敗」が同時に立つような、ありえない組み合わせを型が許し、描画の順番で意味が決まる（#430・#432）。" +
    "同時に起きないものは1つの値（`save: \"idle\" | \"saving\" | \"failed\"` や kind の形）にまとめ、付けるかどうかの印は省略できない値にする";
}
