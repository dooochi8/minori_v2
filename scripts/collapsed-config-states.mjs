import ts from "typescript";
import { projectSources } from "./typescript-project.mjs";
import { declaredName, isNullish, lineOf, unionMembers, walk } from "./typescript-ast.mjs";

const PROJECT = "apps/api";
const SOURCE_DIRECTORY = `${PROJECT}/src/`;
const ENVIRONMENT_INTERFACES = new Set(["CloudflareBindings", "__BaseEnv_CloudflareBindings"]);

function signatureReader(checker) {
  const declaredOnEnvironment = (property) => (property.declarations ?? []).some(({ parent }) => ts.isInterfaceDeclaration(parent) && ENVIRONMENT_INTERFACES.has(parent.name.text));
  const isEnvironment = (parameter) => unionMembers(checker.getTypeAtLocation(parameter)).some((type) => checker.getPropertiesOfType(type).some(declaredOnEnvironment));

  return {
    readsEnvironment: (node) => node.parameters.some(isEnvironment),
    nullishResults(node) {
      const signature = checker.getSignatureFromDeclaration(node);
      const results = signature === undefined ? [] : unionMembers(checker.getReturnTypeOfSignature(signature));
      if (results.length < 2) return [];
      return results.filter((type) => isNullish(type) || (type.flags & ts.TypeFlags.Void) !== 0).map((type) => checker.typeToString(type));
    },
  };
}

export function collapsedConfigStates({ root, virtualFiles = new Map() }) {
  const { checker, sources } = projectSources({ root, project: PROJECT, directory: SOURCE_DIRECTORY, virtualFiles });
  const reader = signatureReader(checker);
  const environmentReaders = [];
  const findings = [];
  for (const { file, source } of sources) {
    walk(source, (node) => {
      if (!ts.isFunctionLike(node) || node.body === undefined || !reader.readsEnvironment(node)) return;
      const name = declaredName(node)?.getText() ?? "名前のない関数";
      environmentReaders.push(name);
      const results = reader.nullishResults(node);
      if (results.length > 0) findings.push({ file, line: lineOf(source, node), name, results });
    });
  }
  return { files: sources.map(({ file }) => file), environmentReaders, findings };
}

export function explainCollapsedConfigState({ file, line, name, results }) {
  return `${file}:${line} ${name} が Worker の env を読んで ${results.join("・")} を返しうる。` +
    "設定が無い（使わない）ことと、あるのに不正なことが同じ値になり、設定を間違えた機能が警告なしで止まる（HIRANO-672）。" +
    "`{ kind: \"unconfigured\" } | { kind: \"invalid\" } | { kind: \"configured\", … }` を返し、invalid では値を含まない1行の警告を出す（例: parseAiWorkerConfig）";
}
