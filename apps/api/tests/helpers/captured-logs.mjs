export function captureLogs(t) {
  const lines = [];
  for (const level of ["log", "info", "warn", "error"]) {
    t.mock.method(console, level, (line) => lines.push({ level, entry: JSON.parse(line) }));
  }
  return lines;
}
