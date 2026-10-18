import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compileFunction } from "node:vm";

const { values } = parseArgs({ options: {
  head: { type: "string" }, output: { type: "string" },
  "require-recovery-action": { type: "boolean", default: false },
} });
assert.match(values.head ?? "", /^[a-f0-9]{40}$/u, "Pass --head with the fixed input SHA");
assert.ok(values.output, "Pass a local evidence directory with --output");
const root = fileURLToPath(new URL("../../", import.meta.url));
const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
assert.equal(head, values.head, "The inspected HEAD must match the fixed input");
const sourcePath = path.join(root, "apps/client/app/mail-compose/generation-result.tsx");
const source = await readFile(sourcePath, "utf8");
const fixedSource = execFileSync("git", ["show", `${head}:apps/client/app/mail-compose/generation-result.tsx`], { cwd: root, encoding: "utf8" });
assert.equal(source, fixedSource, "Inspect the exact committed product source");
const rootRequire = createRequire(path.join(root, "package.json"));
const clientRequire = createRequire(path.join(root, "apps/client/package.json"));
const ts = rootRequire("typescript");
const React = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const compiled = ts.transpileModule(source, { fileName: sourcePath, reportDiagnostics: true, compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} });
assert.equal((compiled.diagnostics ?? []).filter((entry) => entry.category === ts.DiagnosticCategory.Error).length, 0);
const compiledModule = { exports: {} };
compileFunction(compiled.outputText, ["require", "exports", "module"], { filename: sourcePath })(clientRequire, compiledModule.exports, compiledModule);
const { MailGenerationResult } = compiledModule.exports;
const buttons = (node) => {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!React.isValidElement(node)) return [];
  return [...(node.type === "button" ? [node] : []), ...buttons(node.props.children)];
};
const text = (node) => Array.isArray(node) ? node.map(text).join("")
  : React.isValidElement(node) ? text(node.props.children) : node == null ? "" : String(node);
let retries = 0;
const inspect = (observation) => {
  const element = MailGenerationResult({ observation, onRetryObservation: () => { retries++; } });
  return { element, html: renderToStaticMarkup(element), actions: buttons(element) };
};
const unknown = inspect({ kind: "acceptance_unknown", runId: null });
const acceptedUnknown = inspect({ kind: "acceptance_unknown", runId: "synthetic-accepted-run" });
const observed = inspect({ kind: "observation_failed", runId: "synthetic-accepted-run" });
assert.equal(retries, 0, "Rendering must not perform recovery");
assert.match(unknown.html, /受付・処理結果を確認できません/u);
assert.match(unknown.html, /自動で再送しません/u);
assert.equal(acceptedUnknown.actions.length, 0, "A known Run's settlement uncertainty is not an acceptance recovery action");
assert.equal(observed.actions.length, 1);
assert.equal(text(observed.actions[0]), "実行結果を再確認");
observed.actions[0].props.onClick();
assert.equal(retries, 1, "The accepted-result action must call the supplied observation retry");
const result = {
  head, sourceSha256: createHash("sha256").update(source).digest("hex"),
  node: process.version, react: React.version, typescript: ts.version,
  mode: values["require-recovery-action"] ? "require-recovery-action" : "inspect-current-gap",
  unknown: { runId: null, actionCount: unknown.actions.length, actions: unknown.actions.map(text) },
  acceptedUnknown: { runId: "synthetic-accepted-run", actionCount: acceptedUnknown.actions.length },
  observationFailed: { actionCount: observed.actions.length, actions: observed.actions.map(text), callbackCountAfterExplicitClick: retries },
  acceptanceRecoveryImplemented: false,
  notice: "固定ソースのコンポーネント実行・SSR。通常ブラウザ、HTTP、GET-only、Provider件数、local D1、復旧成功の証拠ではない。",
};
const output = path.resolve(values.output);
await mkdir(output, { recursive: true });
for (const [name, rendered] of [["unknown", unknown], ["accepted-unknown", acceptedUnknown], ["observation-failed", observed]]) await writeFile(path.join(output, `${name}.html`), `${rendered.html}\n`);
await writeFile(path.join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result));
if (values["require-recovery-action"]) assert.ok(unknown.actions.length > 0, "受付不明から明示的に受付を確認する操作がない（先行準備の既知RED。本接続は未実装）");
else assert.equal(unknown.actions.length, 0, "This preparation probe characterizes the fixed main gap; replace it with contract-grounded browser tests at integration");
