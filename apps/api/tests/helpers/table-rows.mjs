export async function readTables(database) {
  const { results } = await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all();
  const contents = await database.batch(results.map(({ name }) => database.prepare(`SELECT * FROM "${name}" ORDER BY rowid`)));
  return Object.fromEntries(results.map(({ name }, index) => [name, contents[index].results]));
}
