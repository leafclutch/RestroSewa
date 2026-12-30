import { test } from "node:test";
import assert from "node:assert/strict";
import { firstRows } from "./show-more.ts";

const day = (label: string, n: number) => ({ label, items: Array.from({ length: n }, (_, i) => `${label}${i}`) });
const count = (gs: { visible: string[] }[]) => gs.reduce((s, g) => s + g.visible.length, 0);

test("stops at the limit, part-way through a day, but keeps that day's full items", () => {
  const out = firstRows([day("a", 60), day("b", 70), day("c", 5)], 100);
  assert.deepEqual(out.map((g) => g.visible.length), [60, 40]);
  assert.equal(out[1].items.length, 70); // the day's total still adds up all 70
});

test("1,135 bills appear 100 at a time, none missed or repeated", () => {
  const groups = [day("a", 500), day("b", 635)];
  assert.equal(count(firstRows(groups, 100)), 100);
  assert.equal(count(firstRows(groups, 1100)), 1100);
  const all = firstRows(groups, 1200).flatMap((g) => g.visible);
  assert.equal(new Set(all).size, 1135);
});

test("a day that starts exactly at the limit is not shown as an empty heading", () => {
  assert.equal(firstRows([day("a", 100), day("b", 3)], 100).length, 1);
});
