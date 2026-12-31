export function withOverrides(target, overrides) {
  return new Proxy(target, {
    get(original, property) {
      if (Object.hasOwn(overrides, property)) return overrides[property](original);
      const value = Reflect.get(original, property);
      return typeof value === "function" ? value.bind(original) : value;
    },
  });
}

export function failingQueries(database, matches, error) {
  return withOverrides(database, {
    prepare: (original) => (query) => {
      if (matches(query)) throw error();
      return original.prepare(query);
    },
  });
}

export const unreachableDatabase = (database) => withOverrides(database, {
  prepare: () => () => { throw new Error("D1_ERROR: Network connection lost."); },
});

export const unreachableBucket = (bucket) => withOverrides(bucket, {
  head: () => async () => { throw new Error("R2 head: We encountered an internal error."); },
});

export function changeAfterFirstBatch(database, change) {
  let changed = false;
  return withOverrides(database, {
    batch: (original) => async (statements) => {
      const results = await original.batch(statements);
      if (!changed) {
        changed = true;
        await change();
      }
      return results;
    },
  });
}

export function beforeBatch(database, at, interruption) {
  const seen = { batches: 0 };
  return {
    seen,
    database: withOverrides(database, {
      batch: (original) => async (statements) => {
        seen.batches += 1;
        if (seen.batches === at) await interruption();
        return original.batch(statements);
      },
    }),
  };
}
