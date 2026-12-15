#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildFeatureMap, clientAppDirectory, relativeImports, repositoryRoot } from "./feature-map.mjs";
import { SUITE_OWNER, listScenarioNames, scenariosDirectory } from "./verify-app.mjs";

const recipesPrefix = ".agents/skills/verify/features/";
const scenariosPrefix = `${scenariosDirectory}/`;
const DRIVER_FILES = new Set(["scripts/verify-app.mjs", "scripts/drive-checks.mjs", "scripts/drive-recording.mjs", "scripts/drive-response-body.mjs"]);
const SERVER_PREFIXES = ["apps/api/", "packages/"];
const LOCAL_SCENARIO_LIMIT = 15;
const ROOT_MODULE = `${clientAppDirectory}/root.tsx`;
const SMOKE_SCENARIO = "screens-smoke";
const CRITERIA_HEADING = /^#{1,6}\s*(完了条件|受け入れ条件|受入条件|Acceptance criteria)/iu;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/u;

export const CATEGORIES = Object.freeze({
  screen: "画面",
  client: "画面を特定できない client",
  removed: "削除した client",
  server: "API・共通パッケージ",
  driver: "検証ドライバ",
  scenario: "シナリオ",
  recipe: "検証レシピ",
  other: "画面に出ない",
});

export function parseCriteria(markdown) {
  const criteria = [];
  let inside = false;
  for (const line of markdown.split("\n")) {
    if (/^#{1,6}\s/u.test(line)) {
      inside = CRITERIA_HEADING.test(line);
      continue;
    }
    if (!inside) continue;
    const item = LIST_ITEM.exec(line);
    if (item) criteria.push(item[1]);
  }
  return criteria;
}

function directScreensOf(file, screens) {
  return screens
    .filter((screen) => screen.module === file || screen.components.includes(file) || screen.sharedComponents.includes(file))
    .map((screen) => screen.id);
}

function screensOf(file, screens, importers) {
  const found = new Set();
  const visited = new Set([file]);
  const queue = [file];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === ROOT_MODULE) return screens.map((screen) => screen.id).sort();
    for (const id of directScreensOf(current, screens)) found.add(id);
    for (const importer of importers.get(current) ?? []) {
      if (visited.has(importer)) continue;
      visited.add(importer);
      queue.push(importer);
    }
  }
  return [...found].sort();
}

export function resolveImport(fromFile, specifier, files) {
  const joined = path.posix.join(path.posix.dirname(fromFile), specifier);
  const base = joined.endsWith(".js") ? joined.slice(0, -".js".length) : joined;
  return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find((candidate) => files.has(candidate)) ?? null;
}

export function importersOf(sources) {
  const files = new Set(sources.keys());
  const importers = new Map();
  for (const [file, text] of sources) {
    for (const specifier of relativeImports(text)) {
      const target = resolveImport(file, specifier, files);
      if (target === null) continue;
      importers.set(target, [...(importers.get(target) ?? []), file]);
    }
  }
  return importers;
}

export function parseNameStatus(output) {
  return output.split("\n").filter(Boolean).map((line) => {
    const [status, ...paths] = line.split("\t");
    return { file: paths.at(-1), deleted: status.startsWith("D") };
  });
}

export function classify(file, screens, importers = new Map(), deleted = false) {
  if (DRIVER_FILES.has(file)) return { category: "driver" };
  if (file.startsWith(scenariosPrefix) && file.endsWith(".mjs")) return { category: "scenario", scenario: file.slice(scenariosPrefix.length, -".mjs".length) };
  if (file.startsWith(recipesPrefix) && file.endsWith(".md")) return { category: "recipe", feature: path.posix.basename(file, ".md") };
  if (file.startsWith("apps/client/")) {
    if (deleted) return { category: "removed" };
    const ids = screensOf(file, screens, importers);
    return ids.length > 0 ? { category: "screen", screens: ids } : { category: "client" };
  }
  if (SERVER_PREFIXES.some((prefix) => file.startsWith(prefix))) return { category: "server" };
  return { category: "other" };
}

export function planAcceptance({ changes, screens, scenarios, importers = new Map() }) {
  const files = changes.map(({ file, deleted }) => ({ file, ...classify(file, screens, importers, deleted) }));
  const affectedScreens = [...new Set(files.flatMap((entry) => entry.screens ?? []))].sort();
  const known = new Map(scenarios.map((scenario) => [scenario.name, scenario]));
  const selected = new Map();
  const add = (name, reason) => {
    if (!known.has(name)) return;
    selected.set(name, [...new Set([...(selected.get(name) ?? []), reason])]);
  };

  for (const scenario of scenarios) {
    const matched = scenario.screens.filter((id) => affectedScreens.includes(id));
    if (matched.length > 0) add(scenario.name, `画面 ${matched.join("・")}`);
  }
  for (const entry of files) {
    if (entry.category === "scenario") add(entry.scenario, "シナリオを変更");
    if (entry.category === "recipe") {
      for (const scenario of scenarios.filter((candidate) => candidate.feature === entry.feature)) add(scenario.name, `レシピ ${entry.feature}`);
    }
  }
  const clientChanged = files.some((entry) => ["screen", "client", "removed"].includes(entry.category));
  if (clientChanged) add(SMOKE_SCENARIO, "client の変更");

  const suiteReasons = [];
  if (files.some((entry) => entry.category === "client")) suiteReasons.push("画面を特定できない client の変更がある");
  if (files.some((entry) => entry.category === "driver")) suiteReasons.push("検証ドライバの変更がある");
  if (selected.size > LOCAL_SCENARIO_LIMIT) suiteReasons.push(`手元で回すシナリオが ${LOCAL_SCENARIO_LIMIT} 本を超える`);

  return {
    files,
    affectedScreens,
    scenarios: [...selected.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, reasons]) => ({ name, feature: known.get(name).feature, reasons })),
    missingScenarios: files.filter((entry) => entry.category === "scenario" && !known.has(entry.scenario)).map((entry) => entry.scenario),
    localSuite: suiteReasons.length > 0,
    suiteReasons,
    serverOnly: !clientChanged && files.some((entry) => entry.category === "server"),
  };
}

function cell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function renderPlan({ head, mergeBase, base, plan, criteria }) {
  const counts = Object.entries(CATEGORIES)
    .map(([key, label]) => [label, plan.files.filter((entry) => entry.category === key).length])
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `${label} ${count}`);
  const lines = [
    "# 受け入れ計画",
    "",
    `- 対象コミット: \`${head}\``,
    `- 起点: \`${base}\` との merge-base \`${mergeBase}\``,
    `- 変更ファイル: ${plan.files.length} 件${counts.length > 0 ? `（${counts.join("、")}）` : ""}`,
    `- 影響する画面: ${plan.affectedScreens.length > 0 ? plan.affectedScreens.map((id) => `\`${id}\``).join("、") : "なし"}`,
    "",
    "## 全シナリオと必須検査",
    "",
    `対象コミット \`${head}\` の CI で \`CI result\` が成功していることを確かめる（\`pnpm verify\` 相当の検査と、Drive scenarios ジョブの全シナリオを含む）。`,
    "",
    "## 手元で回すシナリオ",
    "",
  ];
  if (plan.localSuite) {
    lines.push(`一括で回す（${plan.suiteReasons.join("、")}）: \`pnpm drive:ci\``, "");
  }
  if (plan.scenarios.length === 0) {
    lines.push(plan.serverOnly
      ? "なし。API・共通パッケージだけの変更で、画面との対応は機械では決めない。受け入れ条件に画面で見える結果があれば、その機能の検証レシピのシナリオを足す。"
      : "なし。画面に出る変更がない。");
  } else {
    lines.push("| シナリオ | 機能 | 選んだ理由 |", "|---|---|---|");
    for (const scenario of plan.scenarios) lines.push(`| \`${scenario.name}\` | ${scenario.feature} | ${cell(scenario.reasons.join("、"))} |`);
  }
  if (plan.missingScenarios.length > 0) lines.push("", `削除されたシナリオ: ${plan.missingScenarios.map((name) => `\`${name}\``).join("、")}`);
  if (plan.scenarios.length > 0 && !plan.localSuite) {
    lines.push(
      "",
      "```bash",
      "node scripts/verify-app.mjs launch --synthetic",
      `node scripts/verify-app.mjs seed-user --verified --garden ${SUITE_OWNER.garden} --role ${SUITE_OWNER.role}`,
      ...plan.scenarios.map((scenario) => `node scripts/verify-app.mjs run ${scenario.name}`),
      "node scripts/verify-app.mjs cleanup",
      "```",
    );
  }
  lines.push("", "## 受け入れ条件", "");
  if (criteria === null) {
    lines.push("`--criteria <ファイル>` にイシュー本文を渡すと、ここに条件ごとの判定表を出す。");
  } else if (criteria.length === 0) {
    lines.push("渡した本文に「完了条件」「受け入れ条件」の見出しの下の箇条書きがない。手順書の「受け入れ条件」の既定に従う。");
  } else {
    lines.push("| # | 条件 | 根拠 | 判定 |", "|---|---|---|---|");
    criteria.forEach((criterion, index) => lines.push(`| ${index + 1} | ${cell(criterion)} |  | 未判定 |`));
  }
  return `${lines.join("\n")}\n`;
}

function gitRunner(root) {
  return (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

async function loadClientSources(root, git) {
  const files = git(["ls-files", "--", `${clientAppDirectory}/*.ts`, `${clientAppDirectory}/*.tsx`]).split("\n").filter(Boolean);
  return new Map(await Promise.all(files.map(async (file) => [file, await readFile(path.join(root, file), "utf8")])));
}

async function loadScenarios(root) {
  const names = await listScenarioNames(root);
  return Promise.all(names.map(async (name) => {
    const module = await import(pathToFileURL(path.join(root, scenariosDirectory, `${name}.mjs`)).href);
    return { name, feature: module.feature, screens: module.screens };
  }));
}

export function parseArgs(argv) {
  const options = { base: "origin/main", criteria: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--base" || argument === "--criteria") {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith("--")) throw new Error(`${argument} に値がない`);
      options[argument.slice(2)] = value;
    } else throw new Error(`知らない引数: ${argument}`);
  }
  return options;
}

export async function run(argv, {
  root = repositoryRoot,
  git = gitRunner(root),
  log = console.log,
  readText = (file) => readFile(path.resolve(root, file), "utf8"),
  loadScreens = async () => (await buildFeatureMap(root)).screens,
  scenarios = () => loadScenarios(root),
  clientSources = () => loadClientSources(root, git),
} = {}) {
  const options = parseArgs(argv);
  const dirty = git(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty !== "") throw new Error("コミットしていない変更がある。受け入れはコミットに対して行うので、対象コミットを checkout した作業ツリーで実行する。");
  let mergeBase;
  try {
    mergeBase = git(["merge-base", options.base, "HEAD"]);
  } catch {
    throw new Error(`${options.base} との merge-base を取れない。git fetch origin main を実行する。`);
  }
  const head = git(["rev-parse", "HEAD"]);
  const changes = parseNameStatus(git(["diff", "--name-status", "--find-renames", mergeBase, "HEAD"]));
  const plan = planAcceptance({ changes, screens: await loadScreens(), scenarios: await scenarios(), importers: importersOf(await clientSources()) });
  const criteria = options.criteria === null ? null : parseCriteria(await readText(options.criteria));
  if (options.json) log(JSON.stringify({ head, mergeBase, base: options.base, ...plan, criteria }, null, 2));
  else log(renderPlan({ head, mergeBase, base: options.base, plan, criteria }).trimEnd());
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await run(process.argv.slice(2));
  } catch (error) {
    console.error(`acceptance-plan: ${error.message}`);
    process.exitCode = 1;
  }
}
