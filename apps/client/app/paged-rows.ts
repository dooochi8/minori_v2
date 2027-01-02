export interface PagedRows<Row> {
  readonly items: readonly Row[];
  readonly skippedIds: readonly string[];
}

export function appendPage<Row>(current: PagedRows<Row>, next: PagedRows<Row>, idOf: (row: Row) => string): PagedRows<Row> {
  const shownBefore = new Set(current.items.map(idOf));
  const items = [...current.items, ...next.items.filter((row) => !shownBefore.has(idOf(row)))];
  const shown = new Set(items.map(idOf));
  return { items, skippedIds: [...new Set([...current.skippedIds, ...next.skippedIds])].filter((id) => !shown.has(id)) };
}
