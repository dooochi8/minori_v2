const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;
const MAX_MULTIPLIER = 10_000;

function readInteger(environment, name, { min, max }) {
  const raw = environment[name];
  if (raw === undefined || raw === "") return null;
  const value = /^-?\d+$/u.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} は ${min} 以上 ${max} 以下の整数にする: ${JSON.stringify(raw)}`);
  }
  return value;
}

export function fuzzOptions(parameters, environment = process.env) {
  if (!Number.isSafeInteger(parameters.numRuns) || parameters.numRuns < 1) {
    throw new Error(`fuzzOptions には numRuns（1 以上の整数）を渡す: ${JSON.stringify(parameters.numRuns)}`);
  }
  const multiplier = readInteger(environment, "FUZZ_RUNS", { min: 1, max: MAX_MULTIPLIER }) ?? 1;
  const seed = readInteger(environment, "FUZZ_SEED", { min: INT32_MIN, max: INT32_MAX });
  return { ...parameters, numRuns: parameters.numRuns * multiplier, ...(seed === null ? {} : { seed }) };
}
