export type SqlValue = string | number | null;

export interface SqlFragment {
  readonly text: string;
  readonly bindings: readonly SqlValue[];
}

function isFragment(value: SqlValue | SqlFragment): value is SqlFragment {
  return typeof value === "object" && value !== null;
}

export function sql(strings: TemplateStringsArray, ...values: readonly (SqlValue | SqlFragment)[]): SqlFragment {
  let text = strings[0] ?? "";
  const bindings: SqlValue[] = [];
  values.forEach((value, index) => {
    if (isFragment(value)) {
      text += value.text;
      bindings.push(...value.bindings);
    } else {
      text += "?";
      bindings.push(value);
    }
    text += strings[index + 1] ?? "";
  });
  return { text, bindings };
}

export function identifier(name: string): SqlFragment {
  if (!/^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?$/u.test(name)) throw new TypeError(`invalid SQL identifier: ${name}`);
  return { text: name, bindings: [] };
}

export function staticSql(text: string): SqlFragment {
  return { text, bindings: [] };
}

export function joinSql(fragments: readonly SqlFragment[], separator: string): SqlFragment {
  return {
    text: fragments.map((fragment) => fragment.text).join(separator),
    bindings: fragments.flatMap((fragment) => fragment.bindings),
  };
}

export function sqlText(fragment: SqlFragment): string {
  if (fragment.bindings.length !== 0) throw new TypeError("SQL fragment with bindings cannot be used as text");
  return fragment.text;
}

export function prepareSql(database: D1Database, fragment: SqlFragment): D1PreparedStatement {
  return database.prepare(fragment.text).bind(...fragment.bindings);
}

export function changedRows(result: D1Result | undefined, label: string): number {
  const changed = result?.meta.changes;
  if (result?.success !== true || typeof changed !== "number" || !Number.isSafeInteger(changed) || changed < 0) {
    throw new Error(`${label} result is invalid`);
  }
  return changed;
}
