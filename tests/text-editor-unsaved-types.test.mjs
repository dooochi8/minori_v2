import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const clientRoot = fileURLToPath(new URL("../apps/client/", import.meta.url));
const probeFile = `${clientRoot}app/text-editor-unsaved-probe.ts`;
const HEADER = `import { replaceableTextEditor, textEditorOperating, textEditorUnsavedExceptEditBeforeReload, textEditorUnsaved, type TextEditorReady, type TextEditorState, type TextEditorTarget } from "./shared-form/persistent-editor-model.js";
type State = TextEditorState<"geki">;
type Target = TextEditorTarget<"geki">;
`;
const WHOLE_STATE_ONLY = "未保存は kind で絞る前の TextEditorState から求める";

function errorsOf(expressions) {
  const { config } = ts.readConfigFile(`${clientRoot}tsconfig.json`, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, clientRoot);
  const lines = expressions.map((expression, index) => `export const probe${index} = ${expression};`);
  const probe = ts.createSourceFile(probeFile, `${HEADER}${lines.join("\n")}\n`, options.target);
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists } = host;
  host.getSourceFile = (name, ...rest) => (name === probeFile ? probe : getSourceFile.call(host, name, ...rest));
  host.fileExists = (name) => name === probeFile || fileExists.call(host, name);
  const program = ts.createProgram({ rootNames: [probeFile], options: { ...options, composite: false, incremental: false, tsBuildInfoFile: undefined, noEmit: true, types: [] }, host });
  const headerLines = HEADER.split("\n").length - 1;
  const found = expressions.map(() => []);
  for (const diagnostic of program.getSemanticDiagnostics(probe)) {
    const line = probe.getLineAndCharacterOfPosition(diagnostic.start).line - headerLines;
    assert.ok(line >= 0, ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    found[line].push(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
  }
  return found;
}

const NARROWED = {
  "#379 と HIRANO-620 と指導要録の形（ready のときだけ見る）": "(state: State, target: Target) => state.kind === \"ready\" && textEditorUnsaved(state, target)",
  "条件式で ready だけ見る": "(state: State, target: Target) => (state.kind === \"ready\" ? textEditorUnsaved(state, target) : false)",
  "optional chaining で null と一緒に絞る": "(state: State | null, target: Target) => state?.kind === \"ready\" && textEditorUnsaved(state, target)",
  "ready でなければ先に返す": "(state: State, target: Target) => { if (state.kind !== \"ready\") return false; return textEditorUnsaved(state, target); }",
  "switch の ready の枝で見る": "(state: State, target: Target) => { switch (state.kind) { case \"ready\": return textEditorUnsaved(state, target); default: return false; } }",
  "ready に絞った変数を渡す": "(state: TextEditorReady<\"geki\"> | null, target: Target) => textEditorUnsaved(state, target)",
  "unavailable だけ除く": "(state: State, target: Target) => state.kind !== \"unavailable\" && textEditorUnsaved(state, target)",
  "loading だけ除く": "(state: State, target: Target) => state.kind !== \"loading\" && textEditorUnsaved(state, target)",
  "残した編集を除いた判定も ready のときだけ見る": "(state: State, target: Target) => state.kind === \"ready\" && textEditorUnsavedExceptEditBeforeReload(state, target)",
};
const HIDDEN = {
  "修正前の形（ready の dirty を直接読む）": "(state: State) => state.kind === \"ready\" && state.dirty",
  "分割代入で dirty を取り出す": "(state: TextEditorReady<\"geki\">) => { const { dirty } = state; return dirty; }",
  "名前を変えて直接読む": "(state: State) => state.kind === \"ready\" && state.unsaved",
  "HIRANO-903 の修正前の形（ready で操作中でなければ、次の生成で置き換える）": "(state: State | null, target: Target) => state?.kind === \"ready\" && state.target === target && state.operation === null",
  "分割代入で操作を取り出す": "(state: TextEditorReady<\"geki\">) => { const { operation } = state; return operation === null; }",
};
const ALLOWED = {
  "絞る前の状態から求める": "(state: State, target: Target) => textEditorUnsaved(state, target)",
  "残した編集を除いた判定を絞る前の状態から求める": "(state: State, target: Target) => textEditorUnsavedExceptEditBeforeReload(state, target)",
  "状態も対象もまだない": "(state: State | null, target: Target | null) => textEditorUnsaved(state, target)",
  "先に求めてから、保存済みかを ready と合わせて見る": "(state: State, target: Target) => { const unsaved = textEditorUnsaved(state, target); return state.kind === \"ready\" && !unsaved; }",
  "置き換えてよい下書きと、操作中かを、関数で求める": "(state: State | null, target: Target | null) => replaceableTextEditor(state, target) !== null && !textEditorOperating(state, target)",
};

test("下書きの未保存と、置き換えてよいかを ready だけで判定する書き方は、型検査で失敗する", () => {
  const cases = [...Object.entries(NARROWED), ...Object.entries(HIDDEN), ...Object.entries(ALLOWED)];
  const errors = new Map(errorsOf(cases.map(([, expression]) => expression)).map((messages, index) => [cases[index][0], messages]));
  for (const name of Object.keys(NARROWED)) {
    assert.equal(errors.get(name).length, 1, name);
    assert.ok(errors.get(name)[0].includes(WHOLE_STATE_ONLY), `${name}: ${errors.get(name)[0]}`);
  }
  for (const name of Object.keys(HIDDEN)) {
    assert.equal(errors.get(name).length, 1, name);
    assert.match(errors.get(name)[0], /^Property '(?:dirty|unsaved|operation)' does not exist on type/u, name);
  }
  for (const name of Object.keys(ALLOWED)) assert.deepEqual(errors.get(name), [], name);
});
