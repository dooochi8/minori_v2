const IDENTIFIER = /^[a-z_][a-z0-9_]*$/u;

export function identifier(name) {
  if (!IDENTIFIER.test(name)) throw new TypeError(`invalid SQL identifier: ${name}`);
  return `"${name}"`;
}

export function sqlValue(value) {
  if (value === null) return "NULL";
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string" && !value.includes("\u0000")) return `'${value.replaceAll("'", "''")}'`;
  throw new TypeError(`unsupported SQL value: ${typeof value}`);
}

export function sql(strings, ...values) {
  return strings.reduce((text, part, index) => text + sqlValue(values[index - 1]) + part);
}

export function insertSql(table, row) {
  const columns = Object.keys(row);
  return `INSERT INTO ${identifier(table)} (${columns.map(identifier).join(", ")}) VALUES (${columns.map((column) => sqlValue(row[column])).join(", ")})`;
}
