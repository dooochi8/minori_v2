export const SUITE_NAME = /^[a-z][a-z0-9-]*$/u;
const SHARD_SPEC = /^([1-9]\d*)\/([1-9]\d*)$/u;

export function parseShardSpec(spec) {
  const match = SHARD_SPEC.exec(spec ?? "");
  if (match === null) return null;
  const [index, total] = [Number(match[1]), Number(match[2])];
  return index <= total ? { spec, index, total } : null;
}
