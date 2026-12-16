import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

export const AXE_IMPACTS = Object.freeze(["critical", "serious", "moderate", "minor"]);
export const AXE_RUN_OPTIONS = Object.freeze({ resultTypes: ["violations"] });
const UNKNOWN_IMPACT = "unknown";
const IMPACT_ORDER = Object.freeze([...AXE_IMPACTS, UNKNOWN_IMPACT]);

export function axeFile(index) {
  return `${index}.axe.json`;
}

export function axeRequested(value) {
  if (value === undefined) return false;
  if (value === true) return true;
  throw new Error(`--axe は値を取らない（「${value}」を受け取った）。シナリオ名は --axe より前に書く`);
}

export function loadAxe(requireFrom = createRequire(import.meta.url)) {
  const axe = requireFrom("axe-core");
  return { version: axe.version, source: axe.source };
}

export function axeViolations(raw) {
  return raw.map((violation) => ({
    id: violation.id,
    impact: violation.impact ?? UNKNOWN_IMPACT,
    help: violation.help,
    helpUrl: violation.helpUrl,
    nodes: violation.nodes.map((node) => ({ target: node.target, failureSummary: node.failureSummary ?? "" })),
  }));
}

export function axeStepSummary(file, violations) {
  const counts = Object.fromEntries(IMPACT_ORDER.map((impact) => [impact, 0]));
  for (const violation of violations) counts[violation.impact] += 1;
  return {
    file,
    counts,
    rules: violations.map((violation) => ({ id: violation.id, impact: violation.impact, help: violation.help, nodes: violation.nodes.length })),
  };
}

export function formatImpactCounts(counts) {
  const parts = IMPACT_ORDER.filter((impact) => counts[impact] > 0).map((impact) => `${impact} ${counts[impact]}`);
  return parts.length === 0 ? "0" : parts.join("・");
}

export function totalImpactCounts(steps) {
  const total = Object.fromEntries(IMPACT_ORDER.map((impact) => [impact, 0]));
  for (const step of steps) {
    if (!step.axe) continue;
    for (const impact of IMPACT_ORDER) total[impact] += step.axe.counts[impact];
  }
  return total;
}

async function runAxe(page, source) {
  if (!await page.evaluate(() => typeof window.axe === "object")) await page.evaluate(source);
  return page.evaluate(async (options) => (await window.axe.run(document, options)).violations, AXE_RUN_OPTIONS);
}

const NO_AXE = Object.freeze({ version: null, check: async () => null });

function axeChecker(directory) {
  const { version, source } = loadAxe();
  return {
    version,
    check: async (page, index) => {
      const violations = axeViolations(await runAxe(page, source));
      const file = axeFile(index);
      await writeFile(path.join(directory, file), `${JSON.stringify({ axeVersion: version, violations }, null, 2)}\n`);
      return axeStepSummary(file, violations);
    },
  };
}

export function createAxeChecker({ enabled, directory }) {
  return enabled ? axeChecker(directory) : NO_AXE;
}

function impactRank(impact) {
  return IMPACT_ORDER.indexOf(impact);
}

function compareRules(left, right) {
  return impactRank(left.impact) - impactRank(right.impact) || left.id.localeCompare(right.id);
}

function markdownCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function axeRuleRows(steps) {
  const rows = new Map();
  for (const [index, step] of steps.entries()) {
    for (const rule of step.axe?.rules ?? []) {
      const row = rows.get(rule.id) ?? { id: rule.id, impact: rule.impact, help: rule.help, nodes: 0, steps: [] };
      row.nodes += rule.nodes;
      row.steps.push(index + 1);
      rows.set(rule.id, row);
    }
  }
  return [...rows.values()].sort(compareRules);
}

export function renderAxeSection(result) {
  if (!result.axe) return [];
  const rows = axeRuleRows(result.steps);
  const lines = ["", `## a11y 違反（axe-core ${result.axe.version}）`, "", "失敗にはしない（HIRANO-557 の第1段）。要素ごとの対象と理由は各 step の `NN.axe.json`。", ""];
  if (rows.length === 0) return [...lines, "- 違反なし"];
  return [
    ...lines,
    "| 影響 | 規則 | 要素数 | step | 説明 |",
    "|---|---|---|---|---|",
    ...rows.map((row) => `| ${row.impact} | \`${row.id}\` | ${row.nodes} | ${row.steps.join("、")} | ${markdownCell(row.help)} |`),
  ];
}

export function axeInventory(results) {
  const rows = new Map();
  for (const result of results) {
    for (const step of result.steps) {
      const screen = step.screen ?? "—";
      for (const rule of step.axe?.rules ?? []) {
        const key = JSON.stringify([rule.id, screen]);
        const row = rows.get(key) ?? { id: rule.id, impact: rule.impact, help: rule.help, screen, nodes: 0, scenarios: new Set() };
        row.nodes += rule.nodes;
        row.scenarios.add(result.scenario);
        rows.set(key, row);
      }
    }
  }
  return [...rows.values()]
    .map((row) => ({ ...row, scenarios: [...row.scenarios].sort() }))
    .sort((left, right) => compareRules(left, right) || left.screen.localeCompare(right.screen));
}

export function renderAxeInventory(results) {
  const checked = results.filter((result) => result.axe);
  if (checked.length === 0) return "axe の結果がない。`pnpm drive run <シナリオ> --axe` か `pnpm drive suite --axe` で作る。\n";
  const versions = [...new Set(checked.map((result) => result.axe.version))].sort().join("・");
  const rows = axeInventory(checked);
  const steps = checked.flatMap((result) => result.steps.filter((step) => step.axe));
  const lines = [
    `# a11y 違反の一覧（axe-core ${versions}）`,
    "",
    `- 対象: シナリオ ${checked.length} 本、step ${steps.length} 枚`,
    `- 違反（step ごとの規則の延べ数）: ${formatImpactCounts(totalImpactCounts(steps))}`,
    `- 規則と画面の組: ${rows.length} 件`,
  ];
  if (rows.length > 0) {
    lines.push(
      "",
      "| 影響 | 規則 | 画面 | 要素数 | シナリオ | 説明 |",
      "|---|---|---|---|---|---|",
      ...rows.map((row) => `| ${row.impact} | \`${row.id}\` | ${markdownCell(row.screen)} | ${row.nodes} | ${row.scenarios.join("、")} | ${markdownCell(row.help)} |`),
    );
  }
  return `${lines.join("\n")}\n`;
}
