import { readFileSync } from "node:fs";

export const DRIVE_SECONDS = Object.freeze(JSON.parse(readFileSync(new URL("./drive-durations.json", import.meta.url), "utf8")));

export function parseShard(value) {
  if (value === undefined) return null;
  const match = typeof value === "string" ? /^(\d+)\/(\d+)$/u.exec(value) : null;
  const index = match ? Number(match[1]) : 0;
  const total = match ? Number(match[2]) : 0;
  if (index < 1 || index > total) throw new Error(`--shard は「番号/総数」で、1 ≦ 番号 ≦ 総数にする（「${value}」を受け取った）`);
  return { index, total };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function estimatedSeconds(name, seconds = DRIVE_SECONDS) {
  return seconds[name] ?? median(Object.values(seconds));
}

export function partitionScenarios(names, total, seconds = DRIVE_SECONDS) {
  const shards = Array.from({ length: total }, () => ({ names: [], seconds: 0 }));
  const heaviestFirst = [...names].sort((a, b) => estimatedSeconds(b, seconds) - estimatedSeconds(a, seconds) || a.localeCompare(b));
  for (const name of heaviestFirst) {
    const lightest = shards.reduce((best, shard) => (shard.seconds < best.seconds ? shard : best));
    lightest.names.push(name);
    lightest.seconds += estimatedSeconds(name, seconds);
  }
  return shards.map((shard) => ({ names: shard.names.sort(), seconds: shard.seconds }));
}

export function scenariosForShard(names, shard, seconds = DRIVE_SECONDS) {
  if (shard === null) return { names, seconds: names.reduce((sum, name) => sum + estimatedSeconds(name, seconds), 0) };
  return partitionScenarios(names, shard.total, seconds)[shard.index - 1];
}
