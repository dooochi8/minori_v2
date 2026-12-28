import { afterAll, test as vitestTest } from "vitest";

const native = process.getBuiltinModule("node:test");

function parse(args) {
  const rest = [...args];
  const name = typeof rest[0] === "string" ? rest.shift() : undefined;
  const { timeout, ...unsupported } = typeof rest[0] === "object" ? rest.shift() : {};
  const [run] = rest;
  if (Object.keys(unsupported).length > 0) {
    throw new Error(`mutation testing では node:test の ${Object.keys(unsupported).join("・")} を扱えない`);
  }
  if (typeof run !== "function" || run.length > 1) {
    throw new Error("mutation testing では node:test の本体のない試験と、完了を done で知らせる試験を扱えない");
  }
  return { name: name ?? run.name, run, timeout };
}

async function runTest(run) {
  const cleanups = [];
  const subtests = [];
  const mock = new native.mock.constructor();
  const context = {
    mock,
    after: (cleanup) => void cleanups.push(cleanup),
    diagnostic: () => {},
    test: (...args) => {
      const subtest = runTest(parse(args).run);
      subtests.push(subtest);
      return subtest;
    },
  };
  try {
    await run(context);
    await Promise.all(subtests);
  } finally {
    for (const cleanup of cleanups) await cleanup(context);
    mock.reset();
  }
}

export default function test(...args) {
  const { name, run, timeout } = parse(args);
  vitestTest(name, { timeout }, () => runTest(run));
}

export const mock = native.mock;
export { test, afterAll as after };
