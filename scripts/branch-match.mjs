import { SourceMap } from "node:module";

const INLINE_SOURCE_MAP = /\/\/# sourceMappingURL=data:application\/json;(?:charset=[\w-]+;)?base64,([A-Za-z0-9+/=]+)\s*$/u;

const sameShape = (first, second) => first.length === second.length
  && first.every(({ kind, arms }, index) => kind === second[index].kind && arms.length === second[index].arms.length);

function inlineSourceLine(text) {
  const encoded = INLINE_SOURCE_MAP.exec(text);
  if (encoded === null) return null;
  const map = new SourceMap(JSON.parse(Buffer.from(encoded[1], "base64").toString("utf8")));
  const lineStarts = [0, ...Array.from(text.matchAll(/\n/gu), ({ index }) => index + 1)];
  return (offset) => {
    const line = lineStarts.findLastIndex((start) => start <= offset);
    const { originalLine } = map.findEntry(line, offset - lineStarts[line]);
    return originalLine === undefined ? null : originalLine + 1;
  };
}

function keyed(decisions, lineOf) {
  const seen = new Map();
  return decisions.map((decision) => {
    const place = `${lineOf(decision)}:${decision.kind}:${decision.arms.length}`;
    seen.set(place, (seen.get(place) ?? 0) + 1);
    return [`${place}:${seen.get(place)}`, decision];
  });
}

export function matchDecisions(source, executed, executedText) {
  if (sameShape(source, executed)) return executed;
  const sourceLine = inlineSourceLine(executedText);
  if (sourceLine === null) return null;
  const byPlace = new Map(keyed(executed, ({ anchor }) => sourceLine(anchor)));
  return keyed(source, ({ anchorLine }) => anchorLine).map(([place]) => byPlace.get(place) ?? null);
}
