import { DatabaseSync } from "node:sqlite";

const ACCOUNT_TAG = "0123456789abcdef0123456789abcdef";
const UNIT_MS = { MINUTE: 60_000, HOUR: 3_600_000 };

function flatten(value, prefix = "") {
  return Object.entries(value).flatMap(([key, item]) => (
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? flatten(item, `${prefix}${key}.`)
      : [[`${prefix}${key}`, Array.isArray(item) ? JSON.stringify(item) : item]]
  ));
}

function toSqlite(sql, scriptName, now) {
  return sql
    .replaceAll("<ACCOUNT_TAG>", ACCOUNT_TAG)
    .replaceAll("<WORKER>", scriptName)
    .replace(/NOW\(\) - INTERVAL '(\d+)' (MINUTE|HOUR)/gu, (_, amount, unit) => String(now - Number(amount) * UNIT_MS[unit]))
    .replace(/attributes\['([^']+)'\]/gu, (_, key) => `(attributes ->> '$."${key}"')`);
}

export function createWorkersLogs(t) {
  const database = new DatabaseSync(":memory:");
  t.after(() => database.close());
  database.exec("ATTACH ':memory:' AS logs; CREATE TABLE logs.workersLogs (accountTag TEXT, timestamp INTEGER, scriptName TEXT, attributes TEXT)");
  const insert = database.prepare("INSERT INTO logs.workersLogs VALUES (?, ?, ?, ?)");
  return {
    write: (scriptName, timestamp, entry, accountTag = ACCOUNT_TAG) => insert.run(accountTag, timestamp, scriptName, JSON.stringify(Object.fromEntries(flatten(entry)))),
    value: (sql, scriptName, now) => database.prepare(toSqlite(sql, scriptName, now)).get().value ?? 0,
  };
}
