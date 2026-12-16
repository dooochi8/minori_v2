import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

export const AXE_IMPACTS = Object.freeze(["critical", "serious", "moderate", "minor"]);
export const AXE_RUN_OPTIONS = Object.freeze({ resultTypes: ["violations"] });
const UNKNOWN_IMPACT = "unknown";
const IMPACT_ORDER = Object.freeze([...AXE_IMPACTS, UNKNOWN_IMPACT]);
const SELECTOR_ATTRIBUTES_KEPT = Object.freeze(["type", "role", "name"]);
const CONTRAST_FIELDS = Object.freeze(["fgColor", "bgColor", "contrastRatio", "expectedContrastRatio", "fontSize", "fontWeight"]);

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

export function redactSelector(selector) {
  return selector.replace(/\[([\w:-]+)([~|^$*]?=)"(?:[^"\\]|\\.)*"\]/gu, (match, attribute, operator) => (SELECTOR_ATTRIBUTES_KEPT.includes(attribute) ? match : `[${attribute}${operator}"…"]`));
}

function redactTarget(target) {
  return target.map((part) => (Array.isArray(part) ? redactTarget(part) : redactSelector(part)));
}

function contrastData(node) {
  const check = node.any.find((candidate) => candidate.id === "color-contrast" || candidate.id === "color-contrast-enhanced");
  if (!check?.data) return null;
  return Object.fromEntries(CONTRAST_FIELDS.filter((field) => check.data[field] !== undefined).map((field) => [field, check.data[field]]));
}

export function axeViolations(raw) {
  return raw.map((violation) => ({
    id: violation.id,
    impact: violation.impact ?? UNKNOWN_IMPACT,
    help: violation.help,
    helpUrl: violation.helpUrl,
    nodes: violation.nodes.map((node) => {
      const contrast = contrastData(node);
      return {
        target: redactTarget(node.target),
        checks: [...node.any, ...node.all, ...node.none].map((check) => check.id),
        ...(contrast ? { contrast } : {}),
      };
    }),
  }));
}

function zeroCounts() {
  return Object.fromEntries(IMPACT_ORDER.map((impact) => [impact, 0]));
}

export function axeStepSummary(file, violations) {
  const counts = zeroCounts();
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
  const total = zeroCounts();
  for (const step of steps) {
    for (const impact of IMPACT_ORDER) total[impact] += step.axe?.counts[impact] ?? 0;
  }
  return total;
}

async function runAxe(page, { version, source }) {
  if (!await page.evaluate((expected) => window.axe?.version === expected, version)) await page.evaluate(source);
  return page.evaluate(async (options) => (await window.axe.run(document, options)).violations, AXE_RUN_OPTIONS);
}

function firstLine(error) {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0];
}

const NO_AXE = Object.freeze({ enabled: false, version: null, check: async () => null });

function axeChecker(directory, axe) {
  return {
    enabled: true,
    version: axe.version,
    check: async (page, index) => {
      const file = axeFile(index);
      const outcome = await runAxe(page, axe).then((raw) => ({ violations: axeViolations(raw) }), (error) => ({ error: firstLine(error) }));
      await writeFile(path.join(directory, file), `${JSON.stringify({ axeVersion: axe.version, ...outcome }, null, 2)}\n`);
      return outcome.error === undefined ? axeStepSummary(file, outcome.violations) : { ...axeStepSummary(file, []), error: outcome.error };
    },
  };
}

export function createAxeChecker({ enabled, directory, axe = enabled ? loadAxe() : null }) {
  return enabled ? axeChecker(directory, axe) : NO_AXE;
}

function impactRank(impact) {
  return IMPACT_ORDER.indexOf(impact);
}

function heavierImpact(left, right) {
  return impactRank(left) <= impactRank(right) ? left : right;
}

function compareRows(left, right) {
  return impactRank(left.impact) - impactRank(right.impact) || left.id.localeCompare(right.id) || (left.screen ?? "").localeCompare(right.screen ?? "");
}

export function markdownCell(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("|", "\\|").replaceAll("\n", " ");
}

function aggregateRules(entries, keyOf) {
  const rows = new Map();
  for (const { rule, screen, source } of entries) {
    const key = JSON.stringify(keyOf({ rule, screen }));
    const row = rows.get(key) ?? { id: rule.id, impact: rule.impact, help: rule.help, screen, nodes: 0, sources: new Set() };
    row.impact = heavierImpact(row.impact, rule.impact);
    row.nodes += rule.nodes;
    row.sources.add(source);
    rows.set(key, row);
  }
  return [...rows.values()].sort(compareRows);
}

export function axeRuleRows(steps) {
  const entries = steps.flatMap((step, index) => (step.axe?.rules ?? []).map((rule) => ({ rule, screen: null, source: index + 1 })));
  return aggregateRules(entries, ({ rule }) => [rule.id]).map(({ sources, ...row }) => ({ ...row, steps: [...sources] }));
}

export function axeInventory(results) {
  const entries = results.flatMap((result) => result.steps.flatMap((step) => (step.axe?.rules ?? []).map((rule) => ({ rule, screen: step.screen ?? "—", source: result.scenario }))));
  return aggregateRules(entries, ({ rule, screen }) => [rule.id, screen]).map(({ sources, ...row }) => ({ ...row, scenarios: [...sources].sort() }));
}

function checkedSteps(steps) {
  return steps.filter((step) => step.axe);
}

function failedChecks(steps) {
  return checkedSteps(steps).filter((step) => step.axe.error);
}

export function axeTotalLine(result) {
  const checked = checkedSteps(result.steps);
  const failed = failedChecks(result.steps);
  return `a11y 違反（axe-core ${result.axe.version}、検査 ${checked.length} step、step ごとの規則の延べ数）: ${formatImpactCounts(totalImpactCounts(result.steps))}${failed.length > 0 ? `。検査できなかった step ${failed.length}` : ""}`;
}

export function axeStepCell(step) {
  if (step.axe.error) return `[検査できず](${step.axe.file})`;
  return `[${formatImpactCounts(step.axe.counts)}](${step.axe.file})`;
}

export function renderAxeSection(result) {
  if (!result.axe) return [];
  const rows = axeRuleRows(result.steps);
  const lines = ["", `## a11y 違反（axe-core ${result.axe.version}）`, "", "失敗にはしない（HIRANO-557 の第1段）。要素ごとの対象は各 step の `NN.axe.json`。", ""];
  for (const [index, step] of result.steps.entries()) {
    if (step.axe?.error) lines.push(`- step ${index + 1} は検査できなかった: \`${markdownCell(step.axe.error)}\``);
  }
  if (rows.length === 0) return [...lines, "- 違反なし"];
  return [
    ...lines,
    "| 影響 | 規則 | 要素数 | step | 説明 |",
    "|---|---|---|---|---|",
    ...rows.map((row) => `| ${row.impact} | \`${row.id}\` | ${row.nodes} | ${row.steps.join("、")} | ${markdownCell(row.help)} |`),
  ];
}

export function renderAxeInventory(results) {
  const checked = results.filter((result) => result.axe && !result.retakeOf);
  if (checked.length === 0) return "axe の結果がない。`pnpm drive run <シナリオ> --axe` か `pnpm drive suite --axe` で作る。\n";
  const versions = [...new Set(checked.map((result) => result.axe.version))].sort().join("・");
  const rows = axeInventory(checked);
  const steps = checked.flatMap((result) => result.steps);
  const failedScenarios = checked.filter((result) => result.status !== "passed");
  const lines = [
    `# a11y 違反の一覧（axe-core ${versions}）`,
    "",
    `- 対象: シナリオ ${checked.length} 本（失敗して途中まで ${failedScenarios.length} 本${failedScenarios.length > 0 ? `: ${failedScenarios.map((result) => result.scenario).join("、")}` : ""}）、検査 ${checkedSteps(steps).length} step`,
    `- 検査できなかった step: ${failedChecks(steps).length}`,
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
