import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchAllRows } from "./fetch-all.ts";

const server = (n: number, cap: number) => async (from: number, to: number) => ({
  data: Array.from({ length: n }, (_, i) => i).slice(from, Math.min(to + 1, from + cap)),
  error: null,
  count: n,
});

test("reads every row, in order, past the 1000-row cap", async () => {
  for (const n of [0, 1, 999, 1000, 1001, 7345]) {
    const rows = await fetchAllRows<number>(server(n, 1000));
    assert.deepEqual(rows, Array.from({ length: n }, (_, i) => i));
  }
});

test("a server capped lower than the page size still gives everything", async () => {
  assert.equal((await fetchAllRows<number>(server(1234, 100))).length, 1234);
});

test("a failed or short page throws instead of giving a low total", async () => {
  await assert.rejects(
    fetchAllRows(async (from) =>
      from === 0
        ? { data: Array(1000).fill(0), error: null, count: 1500 }
        : { data: null, error: { message: "timeout" }, count: null }
    ),
    /timeout/
  );
  await assert.rejects(
    fetchAllRows(async (from) => ({
      data: from === 0 ? Array(1000).fill(0) : [],
      error: null,
      count: 1500,
    })),
    /1000 of 1500/
  );
});
