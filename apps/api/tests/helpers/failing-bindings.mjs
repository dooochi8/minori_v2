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
