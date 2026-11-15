import { readFile } from "node:fs/promises";

export function parseStateCharts(markdown) {
  const charts = [];
  for (const [, body] of markdown.matchAll(/```mermaid\nstateDiagram-v2\n([\s\S]*?)```/gu)) {
    const states = new Map();
    const edges = [];
    for (const raw of body.split("\n")) {
      const line = raw.trim();
      const state = /^state "([^"]+)" as (\w+)$/u.exec(line);
      if (state) {
        states.set(state[2], state[1]);
        continue;
      }
      const edge = /^(\[\*\]|\w+) --> (\[\*\]|\w+)(?: : (.+))?$/u.exec(line);
      if (edge) {
        const label = edge[3] ?? "";
        edges.push({ from: edge[1], to: edge[2], label, tag: /\[(\w+)\]$/u.exec(label)?.[1] ?? null });
      }
    }
    charts.push({ states, edges });
  }
  return charts;
}

export async function readStateCharts(url) {
  return parseStateCharts(await readFile(url, "utf8"));
}

export function edgeKeys(edges, { includeTerminals = false, withTag = false } = {}) {
  return edges
    .filter((edge) => includeTerminals || (edge.from !== "[*]" && edge.to !== "[*]"))
    .map((edge) => `${edge.from}->${edge.to}${withTag ? `[${edge.tag}]` : ""}`)
    .sort();
}

export function unionLiterals(source, typeName) {
  const match = new RegExp(`export type ${typeName} =([^;]+);`, "u").exec(source);
  if (!match) throw new Error(`${typeName} が見つからない`);
  return [...match[1].matchAll(/"([^"]+)"/gu)].map((literal) => literal[1]).sort();
}
