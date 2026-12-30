/**
 * The first `limit` rows of a grouped list. Each group keeps its full `items`, so a
 * heading's total still covers the whole group when only part of it is on screen.
 */
export function firstRows<T, G extends { items: T[] }>(
  groups: (G & { items: T[] })[],
  limit: number
): (G & { visible: T[] })[] {
  const out: (G & { visible: T[] })[] = [];
  let left = limit;
  for (const g of groups) {
    if (left <= 0) break;
    const visible = g.items.slice(0, left);
    left -= visible.length;
    out.push({ ...g, visible });
  }
  return out;
}
