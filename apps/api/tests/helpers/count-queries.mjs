import assert from "node:assert/strict";

import { withOverrides } from "./failing-bindings.mjs";

export const QUERY_BUDGET_PER_INVOCATION = 50;

export function countQueries(database) {
  const counter = { queries: 0 };
  const executed = new Set(["first", "all", "run", "raw"]);
  const originals = new WeakMap();
  const wrapStatement = (statement) => {
    const wrapped = new Proxy(statement, {
      get(target, property) {
        if (property === "bind") return (...values) => wrapStatement(target.bind(...values));
        const value = Reflect.get(target, property);
        if (typeof value !== "function") return value;
        return (...args) => {
          if (executed.has(property)) counter.queries += 1;
          return value.apply(target, args);
        };
      },
    });
    originals.set(wrapped, statement);
    return wrapped;
  };
  const counted = withOverrides(database, {
    prepare: (original) => (query) => wrapStatement(original.prepare(query)),
    batch: (original) => (statements) => {
      counter.queries += 1;
      return original.batch(statements.map((statement) => originals.get(statement)));
    },
    exec: () => () => assert.fail("exec は回数を数えられない"),
    withSession: () => () => assert.fail("withSession は回数を数えられない"),
  });
  return { counter, database: counted };
}
