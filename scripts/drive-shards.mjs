import { readFileSync } from "node:fs";

export const DRIVE_SECONDS = Object.freeze(JSON.parse(readFileSync(new URL("./drive-durations.json", import.meta.url), "utf8")));

export function parseShard(value) {
  if (value === undefined) return null;
  const match = typeof value === "string" ? /^(\d+)\/(\d+)$/u.exec(value) : null;
  if (match === null) throw new Error(`--shard は「番号/総数」で書く（「${value}」を受け取った）`);
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (index < 1 || index > total) throw new Error(`--shard は 1 ≦ 番号 ≦ 総数にする（「${value}」を受け取った）`);
  return { index, total };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function estimateSeconds(names, seconds = DRIVE_SECONDS) {
  const fallback = median(Object.values(seconds));
  return new Map(names.map((name) => [name, seconds[name] ?? fallback]));
}

export function partitionScenarios(names, total, seconds = DRIVE_SECONDS) {
  const estimates = estimateSeconds(names, seconds);
  const shards = Array.from({ length: total }, () => ({ names: [], seconds: 0 }));
  const heaviestFirst = [...names].sort((a, b) => estimates.get(b) - estimates.get(a) || a.localeCompare(b));
  for (const name of heaviestFirst) {
    const lightest = shards.reduce((best, shard) => (shard.seconds < best.seconds ? shard : best));
    lightest.names.push(name);
    lightest.seconds += estimates.get(name);
  }
  return shards.map((shard) => ({ names: shard.names.sort(), seconds: shard.seconds }));
}

export const REMEASURE_RUNS = 3;

export function updatedDurations(names, results, seconds = DRIVE_SECONDS) {
  const measured = Map.groupBy(
    results.filter((result) => result.status === "passed" && result.retakeOf === null && !result.axe && Number.isInteger(result.durationMs)),
    (result) => result.scenario,
  );
  const updated = (name) => {
    const runs = (measured.get(name) ?? []).map((result) => result.durationMs / 1000);
    if (runs.length === 0 || (seconds[name] !== undefined && runs.length < REMEASURE_RUNS)) return seconds[name];
    return Math.max(1, Math.round(median(runs)));
  };
  return Object.fromEntries([...names].sort().map((name) => [name, updated(name)]).filter(([, value]) => value !== undefined));
}

export function requireListed(names, seconds) {
  const unlisted = names.filter((name) => seconds[name] === undefined);
  if (unlisted.length > 0) throw new Error(`所要時間の表にないシナリオ: ${unlisted.join("、")}。撮り直しと --axe を除いて、成功した実行が1回要る`);
}
