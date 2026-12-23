#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { requireInput } from "./cli-input.mjs";
import { clientAppDirectory, moduleCandidates, outputJson, recipesDirectory, relativeImports, repositoryRoot } from "./feature-map.mjs";
import { SUITE_OWNER, scenariosDirectory } from "./verify-app.mjs";

const DRIVER_ENTRY = "scripts/verify-app.mjs";
const ROOT_MODULE = `${clientAppDirectory}/root.tsx`;
const LOCAL_SCENARIO_LIMIT = 20;
const SOURCE_TREES = [clientAppDirectory, scenariosDirectory, "scripts"];
const SOURCE_FILE = /\.(?:tsx?|mjs|css)$/u;
const PACKAGE_IMPORT = /\bfrom\s+["']@minori\/([a-z-]+)/gu;
const STYLE_IMPORT = /^\s*@import\s+["'](\.{1,2}\/[^"']+)["']/gmu;
const CRITERIA_HEADING = /^#{1,6}\s*(?:完了条件|受け入れ条件|受入条件|Acceptance criteria)\s*$/iu;
const EXCLUDED_HEADING = /^#{1,6}\s*(?:対象外|背景|目的|Out of scope)\s*$/iu;
const HEADING = /^(#{1,6})\s/u;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/u;
const COLLAPSIBLE = /^>>>/u;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/u;

const CATEGORIES = Object.freeze({
  screen: "画面",
  client: "画面を特定できない client",
  removed: "削除した client",
  package: "client が使うパッケージ",
  server: "API・共通パッケージ",
  driver: "検証ドライバ",
  scenario: "シナリオ",
  recipe: "検証レシピ",
  other: "画面に出ない",
});

export function parseCriteria(markdown) {
  const criteria = [];
  let depth = null;
  let excludedDepth = null;
  let fence = null;
  let collapsed = false;
  let parentIndent = null;
  for (const line of markdown.split("\n")) {
    const marker = FENCE.exec(line);
    if (fence === null && marker) {
      fence = marker[1];
      continue;
    }
    if (fence !== null) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && marker[2].trim() === "") fence = null;
      continue;
    }
    if (COLLAPSIBLE.test(line)) {
      collapsed = !collapsed;
      continue;
    }
    if (collapsed) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (excludedDepth !== null && level <= excludedDepth) excludedDepth = null;
      if (CRITERIA_HEADING.test(line)) depth = level;
      else if (depth !== null && level <= depth) depth = null;
      else if (depth !== null && excludedDepth === null && EXCLUDED_HEADING.test(line)) excludedDepth = level;
      parentIndent = null;
      continue;
    }
    if (depth === null || excludedDepth !== null) continue;
    const item = LIST_ITEM.exec(line);
    if (!item) continue;
    const indent = item[1].length;
    if (parentIndent !== null && indent > parentIndent) criteria[criteria.length - 1] += ` / ${item[2]}`;
    else {
      criteria.push(item[2]);
      parentIndent = indent;
    }
  }
  return criteria;
}

export function parseNameStatus(output) {
  const fields = output.split("\0");
  const changes = [];
  for (let index = 0; index < fields.length && fields[index] !== "";) {
    const status = fields[index];
    const renamed = status.startsWith("R") || status.startsWith("C");
    if (renamed && status.startsWith("R")) changes.push({ file: fields[index + 1], deleted: true });
    changes.push({ file: fields[index + (renamed ? 2 : 1)], deleted: status.startsWith("D") });
    index += renamed ? 3 : 2;
  }
  return changes;
}

function specifiersOf(file, text) {
  if (file.endsWith(".css")) return [...text.matchAll(STYLE_IMPORT)].map((match) => match[1]);
  return relativeImports(text, { styles: true });
}

function importGraph(sources) {
  const files = new Set(sources.keys());
  const imports = new Map();
  const importers = new Map();
  for (const [file, text] of sources) {
    const targets = specifiersOf(file, text)
      .map((specifier) => moduleCandidates(file, specifier).find((candidate) => files.has(candidate)))
      .filter((target) => target !== undefined);
    imports.set(file, targets);
    for (const target of targets) importers.set(target, [...(importers.get(target) ?? []), file]);
  }
  return { imports, importers };
}

function reachable(starts, edges) {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    for (const next of edges.get(queue.shift()) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

function packageUsers(sources) {
  const users = new Map();
  for (const [file, text] of sources) {
    if (!file.startsWith(`${clientAppDirectory}/`)) continue;
    for (const match of text.matchAll(PACKAGE_IMPORT)) users.set(match[1], [...new Set([...(users.get(match[1]) ?? []), file])]);
  }
  return users;
}

function screensReachedFrom(starts, { screens, graph }) {
  const touched = reachable(starts, graph.importers);
  if (touched.has(ROOT_MODULE)) return screens.map((screen) => screen.id).sort();
  return screens.filter((screen) => touched.has(screen.module)).map((screen) => screen.id).sort();
}

function scenarioName(file) {
  const relative = file.slice(scenariosDirectory.length + 1);
  return relative.endsWith(".mjs") && !relative.includes("/") ? relative.slice(0, -".mjs".length) : null;
}

function classify({ file, deleted }, context) {
  const { graph, packages } = context;
  if (context.driverFiles.has(file)) return { category: "driver" };
  if (file.startsWith(`${scenariosDirectory}/`)) {
    const users = [...reachable([file], graph.importers)].map(scenarioName).filter((name) => name !== null);
    return { category: "scenario", scenarios: users, removedScenario: deleted ? scenarioName(file) : null };
  }
  if (file.startsWith(`${recipesDirectory}/`) && file.endsWith(".md") && path.posix.basename(file) !== "README.md") {
    return { category: "recipe", feature: path.posix.basename(file, ".md") };
  }
  if (file.startsWith("apps/client/")) {
    if (deleted) return { category: "removed" };
    const ids = screensReachedFrom([file], context);
    return ids.length > 0 ? { category: "screen", screens: ids } : { category: "client" };
  }
  const packageName = /^packages\/([^/]+)\//u.exec(file)?.[1];
  if (packageName && packages.has(packageName)) return { category: "package", screens: screensReachedFrom(packages.get(packageName), context) };
  if (packageName || file.startsWith("apps/api/")) return { category: "server" };
  return { category: "other" };
}

function decide({ suiteReasons, scenarios, serverChanged }) {
  if (suiteReasons.length > 0) return "suite";
  if (scenarios.length > 0) return "scenarios";
  return serverChanged ? "server-only" : "none";
}

export function planAcceptance({ changes, screens, scenarios, sources }) {
  const graph = importGraph(sources);
  const context = { screens, graph, packages: packageUsers(sources), driverFiles: reachable([DRIVER_ENTRY], graph.imports) };
  const files = changes.map((change) => ({ file: change.file, ...classify(change, context) }));
  const affectedScreens = [...new Set(files.flatMap((entry) => entry.screens ?? []))].sort();
  const known = new Map(scenarios.map((scenario) => [scenario.name, scenario]));
  const selected = new Map();
  const add = (name, reason) => {
    if (known.has(name)) selected.set(name, [...new Set([...(selected.get(name) ?? []), reason])]);
  };

  for (const scenario of scenarios) {
    const matched = scenario.screens.filter((id) => affectedScreens.includes(id));
    if (matched.length > 0) add(scenario.name, `画面 ${matched.join("・")}`);
  }
  if (affectedScreens.length > 0 || files.some((entry) => entry.category === "client" || entry.category === "removed")) {
    for (const scenario of scenarios.filter((candidate) => candidate.screens.length === 0)) add(scenario.name, "全画面を見るシナリオ");
  }
  for (const entry of files) {
    for (const name of entry.scenarios ?? []) add(name, path.posix.basename(entry.file) === `${name}.mjs` ? "シナリオを変更" : `${path.posix.basename(entry.file)} を import`);
    if (entry.category === "recipe") {
      for (const scenario of scenarios.filter((candidate) => candidate.feature === entry.feature)) add(scenario.name, `レシピ ${entry.feature}`);
    }
  }

  const suiteReasons = [];
  if (files.some((entry) => entry.category === "client")) suiteReasons.push("画面を特定できない client の変更がある");
  if (files.some((entry) => entry.category === "package" && entry.screens.length === 0)) suiteReasons.push("画面を特定できない、client が使うパッケージの変更がある");
  if (files.some((entry) => entry.category === "driver")) suiteReasons.push("検証ドライバの変更がある");
  if (selected.size > LOCAL_SCENARIO_LIMIT) suiteReasons.push(`手元で回すシナリオが ${LOCAL_SCENARIO_LIMIT} 本を超える`);
  const chosen = [...selected.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, reasons]) => ({ name, feature: known.get(name).feature, reasons }));

  return {
    files,
    affectedScreens,
    kind: decide({ suiteReasons, scenarios: chosen, serverChanged: files.some((entry) => entry.category === "server") }),
    scenarios: chosen,
    suiteReasons,
    removedScenarios: files.map((entry) => entry.removedScenario).filter((name) => name),
  };
}

function cell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function scenarioCommands(head, plan) {
  const drive = plan.kind === "suite"
    ? ["pnpm drive:ci"]
    : [
      "node scripts/verify-app.mjs launch --synthetic",
      "node scripts/verify-app.mjs doctor",
      `node scripts/verify-app.mjs seed-user --verified --garden ${SUITE_OWNER.garden} --role ${SUITE_OWNER.role}`,
      ...plan.scenarios.map((scenario) => `node scripts/verify-app.mjs run ${scenario.name}`),
      "node scripts/verify-app.mjs cleanup --run-id <launch が出した runId>",
    ];
  return ["```bash", `git checkout --detach ${head}`, "pnpm install --frozen-lockfile && pnpm typegen && pnpm exec tsc -b", ...drive, "```"];
}

const KIND_TEXT = Object.freeze({
  suite: (plan) => `全シナリオを一括で回す（${plan.suiteReasons.join("、")}）。`,
  scenarios: () => "次のシナリオを回す。",
  "server-only": () => "なし。API・共通パッケージだけの変更で、画面との対応は機械では決めない。受け入れ条件に画面で見える結果があれば、その機能の検証レシピのシナリオを足す。",
  none: () => "なし。画面に出る変更がない。",
});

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
    `- 変更ファイル: ${plan.files.length} 件（${counts.join("、")}）`,
    `- 影響する画面: ${plan.affectedScreens.length > 0 ? plan.affectedScreens.map((id) => `\`${id}\``).join("、") : "なし"}`,
    "",
    "## 全シナリオと必須検査",
    "",
    `対象コミット \`${head}\` の check run \`CI result\` が成功していることを確かめる（\`pnpm verify\` 相当の検査と、Drive scenarios (1〜2/2) ジョブの全シナリオを含む）。`,
    "",
    "## 手元で回すシナリオ",
    "",
    KIND_TEXT[plan.kind](plan),
  ];
  if (plan.scenarios.length > 0) {
    lines.push("", "| シナリオ | 機能 | 選んだ理由 |", "|---|---|---|");
    for (const scenario of plan.scenarios) lines.push(`| \`${scenario.name}\` | ${scenario.feature} | ${cell(scenario.reasons.join("、"))} |`);
  }
  if (plan.removedScenarios.length > 0) lines.push("", `削除されたシナリオ: ${plan.removedScenarios.map((name) => `\`${name}\``).join("、")}`);
  if (plan.kind === "suite" || plan.kind === "scenarios") lines.push("", ...scenarioCommands(head, plan));
  lines.push("", "## 受け入れ条件", "");
  if (criteria === null) lines.push("`--criteria <ファイル>` にイシュー本文を渡すと、ここに条件ごとの判定表を出す。");
  else {
    lines.push("| # | 条件 | 根拠 | 判定 |", "|---|---|---|---|");
    criteria.forEach((criterion, index) => lines.push(`| ${index + 1} | ${cell(criterion)} |  | 未判定 |`));
  }
  return `${lines.join("\n")}\n`;
}

export function parseBlobs(buffer, names) {
  const blobs = new Map();
  let offset = 0;
  for (const name of names) {
    const end = buffer.indexOf(0x0a, offset);
    const header = buffer.subarray(offset, end).toString("utf8");
    const [, type, size] = header.split(" ");
    if (type !== "blob") throw new Error(`${name} を読めない: ${header}`);
    blobs.set(name, buffer.subarray(end + 1, end + 1 + Number(size)).toString("utf8"));
    offset = end + 1 + Number(size) + 1;
  }
  return blobs;
}

function gitAt(root) {
  const git = (args, options = {}) => execFileSync("git", args, { cwd: root, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], ...options });
  return {
    text: (args) => git(args, { encoding: "utf8" }),
    blobs: (commit, files) => parseBlobs(git(["cat-file", "--batch"], { input: files.map((file) => `${commit}:${file}\n`).join("") }), files),
  };
}

export function scenarioMeta(name, source) {
  const feature = /^export const feature = "([^"]+)";$/mu.exec(source)?.[1];
  const screens = /^export const screens = (\[[^\]]*\]);$/mu.exec(source)?.[1];
  if (feature === undefined || screens === undefined) throw new Error(`シナリオ ${name} の feature と screens を読めない`);
  return { name, feature, screens: JSON.parse(screens) };
}

export function parseArgs(argv) {
  const options = { base: "origin/main", head: "HEAD", criteria: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") options.json = true;
    else if (["--base", "--head", "--criteria"].includes(argument)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith("--")) throw new Error(`${argument} に値がない`);
      options[argument.slice(2)] = value;
    } else throw new Error(`知らない引数: ${argument}`);
  }
  return options;
}

function failureText(error) {
  return String(error.stderr ?? error.message).trim();
}

export function requiredCriteria(markdown) {
  const criteria = parseCriteria(markdown);
  if (criteria.length === 0) throw new Error("「完了条件」「受け入れ条件」の見出しの下に数える箇条書きがない（「対象外」の見出しの下と折りたたみの中は数えない）。イシュー本文をそのまま渡すか、条件のないイシューなら --criteria を外す");
  return criteria;
}

export async function run(argv, {
  root = repositoryRoot,
  git = gitAt(root),
  log = console.log,
  readCriteria = (file) => requireInput("--criteria", path.resolve(root, file), { kind: "text", parse: requiredCriteria }),
} = {}) {
  const options = parseArgs(argv);
  const criteria = options.criteria === null ? null : await readCriteria(options.criteria);
  let head;
  let mergeBase;
  try {
    head = git.text(["rev-parse", "--verify", `${options.head}^{commit}`]).trim();
    mergeBase = git.text(["merge-base", options.base, head]).trim();
  } catch (error) {
    throw new Error(`--head ${options.head} と --base ${options.base} の merge-base を取れない。両方を git fetch したか、名前の打ち間違いがないか確かめる。git: ${failureText(error)}`);
  }
  const changes = parseNameStatus(git.text(["diff", "-z", "--name-status", "--find-renames", mergeBase, head]));
  if (changes.length === 0) throw new Error(`--base ${options.base} から ${head} までの差分が空。マージ済みのコミットなら --base ${head}^ を指定する。`);
  const files = git.text(["ls-tree", "-r", "-z", "--name-only", head, "--", ...SOURCE_TREES]).split("\0").filter((file) => SOURCE_FILE.test(file));
  const blobs = git.blobs(head, [outputJson, ...files]);
  const screens = JSON.parse(blobs.get(outputJson)).screens.map(({ id, module }) => ({ id, module }));
  const scenarios = files.filter((file) => file.startsWith(`${scenariosDirectory}/`) && scenarioName(file) !== null)
    .map((file) => scenarioMeta(scenarioName(file), blobs.get(file)));
  const sources = new Map(files.map((file) => [file, blobs.get(file)]));
  const plan = planAcceptance({ changes, screens, scenarios, sources });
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
