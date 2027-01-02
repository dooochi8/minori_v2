import path from "node:path";
import ts from "typescript";

function compilerHost(options, virtualFiles) {
  const host = ts.createCompilerHost(options, true);
  const fileExists = host.fileExists.bind(host);
  const directoryExists = host.directoryExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (name) => virtualFiles.has(name) || fileExists(name);
  host.directoryExists = (name) => [...virtualFiles.keys()].some((file) => file.startsWith(`${name}${path.sep}`)) || directoryExists(name);
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) => {
    const text = virtualFiles.get(name);
    return text === undefined ? getSourceFile(name, languageVersion, onError, shouldCreate) : ts.createSourceFile(name, text, languageVersion, true);
  };
  host.useSourceOfProjectReferenceRedirect = () => true;
  return host;
}

export function createProjectProgram(root, project, virtualFiles = new Map()) {
  const configPath = path.join(root, project, "tsconfig.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configPath), undefined, configPath);
  const directory = `${path.join(root, project)}${path.sep}`;
  const extra = [...virtualFiles.keys()].filter((name) => name.startsWith(directory));
  const { tsBuildInfoFile: _buildInfo, ...options } = { ...parsed.options, noEmit: true, composite: false, declaration: false, declarationMap: false, sourceMap: false, incremental: false };
  return ts.createProgram({ rootNames: [...parsed.fileNames, ...extra], options, projectReferences: parsed.projectReferences, host: compilerHost(options, virtualFiles) });
}

export function repositoryPathOf(root) {
  return (source) => path.relative(root, source.fileName).split(path.sep).join("/");
}

export function projectSources({ root, project, directory, virtualFiles }) {
  const program = createProjectProgram(root, project, virtualFiles);
  const fileOf = repositoryPathOf(root);
  const sources = program.getSourceFiles().filter((source) => !source.isDeclarationFile && fileOf(source).startsWith(directory)).map((source) => ({ file: fileOf(source), source }));
  return { checker: program.getTypeChecker(), fileOf, sources };
}
