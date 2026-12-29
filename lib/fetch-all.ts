// The API returns at most 1000 rows per request and says nothing about the rest,
// so any total added up in code from one unpaged read is silently too low once a
// restaurant grows past that. Read such lists through here.

const PAGE = 1000;
const PARALLEL = 4;

type PageResult = {
  data: unknown[] | null;
  error: { message: string } | null;
  count?: number | null;
};

/**
 * Every row of a query. `page(from, to)` must build a FRESH query each call, with
 * `select(cols, { count: "exact" })`, a total order (created_at, then id) and
 * `.range(from, to)`. Order oldest-first: a row inserted mid-read then lands at
 * the end instead of shifting the pages under us.
 *
 * Throws when a page fails: a missing page must never pass for a lower total.
 */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult>,
  size = PAGE
): Promise<T[]> {
  const read = async (from: number, to: number) => {
    const res = await page(from, to);
    if (res.error) throw new Error(`Could not load all rows: ${res.error.message}`);
    return res;
  };

  const first = await read(0, size - 1);
  const rows = (first.data ?? []) as T[];
  if (first.count == null) throw new Error("fetchAllRows needs select(…, { count: \"exact\" })");
  const total = first.count;
  // A server capped below `size` hands back a shorter page; step by what it gives.
  const step = rows.length;
  if (step === 0 || step >= total) return rows;

  const starts: number[] = [];
  for (let from = step; from < total; from += step) starts.push(from);
  for (let i = 0; i < starts.length; i += PARALLEL) {
    const pages = await Promise.all(
      starts.slice(i, i + PARALLEL).map((from) => read(from, from + step - 1))
    );
    for (const p of pages) rows.push(...((p.data ?? []) as T[]));
  }
  if (rows.length < total) {
    throw new Error(`Could not load all rows: got ${rows.length} of ${total}`);
  }
  return rows;
}
