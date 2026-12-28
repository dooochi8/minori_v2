import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describeInput, optionalInput, requireInput } from "./cli-input.mjs";
import { sha256Hex } from "./sha256.mjs";
import { parseShardSpec } from "./shard-spec.mjs";

const RECORD_VERSION = 1;
const RERUN_HINT = "CI の古い実行を一部だけ再実行したときは、保存期間を過ぎた記録が消えているので、全部のジョブを再実行する。";

export class CoverageFailure extends Error {}

export function writeRecord(directory, { suite, shard }, files) {
  const file = path.join(directory, `${suite}-${shard.index}-of-${shard.total}.json`);
  const record = {
    version: RECORD_VERSION,
    suite,
    shard: shard.spec,
    files: Object.fromEntries([...files.keys()].toSorted().map((name) => {
      const { text, reached } = files.get(name);
      return [name, { digest: sha256Hex(text), reached: reached.map((arms) => arms.map(Number).join("")) }];
    })),
  };
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  return file;
}

function parseRecord(record) {
  const shard = typeof record?.shard === "string" ? parseShardSpec(record.shard) : null;
  if (record?.version !== RECORD_VERSION || typeof record.suite !== "string" || shard === null || typeof record.files !== "object" || record.files === null) {
    throw new Error(`scripts/branch-coverage.mjs が書いた記録（version ${RECORD_VERSION}）ではない`);
  }
  return { ...record, shard };
}

export function recordNames(label, directory, hint) {
  const entries = optionalInput(label, directory, { kind: "directory" });
  if (entries === null) throw new CoverageFailure(`${describeInput(label, { status: "missing", path: directory })}。${hint}`);
  const names = entries.map(({ name }) => name).filter((name) => name.endsWith(".json"));
  if (names.length === 0) throw new CoverageFailure(`${directory} に網羅率の記録がない。${hint}`);
  return names;
}

export function readRecords(directory, required = []) {
  const names = recordNames("--records", directory, RERUN_HINT);
  const records = names.map((name) => requireInput("--records", path.join(directory, name), { kind: "json", parse: parseRecord }));
  const suites = Map.groupBy(records, ({ suite }) => suite);
  const missing = required.filter((suite) => !suites.has(suite));
  if (missing.length > 0) throw new CoverageFailure(`${missing.join("・")} の網羅率の記録がない。${RERUN_HINT}`);
  for (const [suite, shards] of suites) {
    const specs = shards.map(({ shard }) => shard.spec).toSorted();
    const { total } = shards[0].shard;
    const expected = Array.from({ length: total }, (_, index) => `${index + 1}/${total}`).toSorted();
    if (specs.join() !== expected.join()) throw new CoverageFailure(`${suite} の shard の記録がそろわない（あるのは ${specs.join(", ")}）。${RERUN_HINT}`);
  }
  return records;
}

export function reachedIn(records, file, text) {
  const current = sha256Hex(text);
  const entries = records.flatMap(({ suite, files }) => (files[file] === undefined ? [] : [{ suite, ...files[file] }]));
  const stale = entries.find((entry) => entry.digest !== current);
  if (stale !== undefined) throw new CoverageFailure(`${file} が ${stale.suite} の記録を取ったあとに変わっている。試験を回し直して記録を取り直す。`);
  return (decisionIndex, armIndex) => entries.some(({ reached }) => reached[decisionIndex][armIndex] === "1");
}
