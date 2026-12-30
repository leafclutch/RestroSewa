import { test } from "node:test";
import assert from "node:assert/strict";
import { runningSales } from "./running-sales.ts";

const now = new Date("2026-12-29T10:00:00Z");
const roomDay = { newDayHour: 6, doubleHour: 12, shiftHours: 0 };

test("nothing open is zero", () => assert.deepEqual(runningSales([], [], now), { amount: 0, count: 0 }));

test("open tables count only what was not cancelled", () => {
  assert.deepEqual(
    runningSales([[{ item_price: 150, active_quantity: 2 }, { item_price: 500, active_quantity: 0 }]], [], now),
    { amount: 300, count: 1 }
  );
});

test("a table with nothing ordered, or everything cancelled, is not a bill yet", () => {
  const bills = [[], [{ item_price: 90, active_quantity: 0 }], [{ item_price: 90, active_quantity: 1 }]];
  assert.deepEqual(runningSales(bills, [], now), { amount: 90, count: 1 });
});

test("a guest in house counts nights, extras, food, tax and service", () => {
  const stay = {
    // 28 Dec 8 PM Nepal, now 29 Dec 3:45 PM: past noon, so the second night has begun.
    stay: { check_in_at: "2026-12-28T14:15:00Z", check_out_at: null, room_rate: 1000 },
    extras: [{ id: "x", type: "laundry", description: null, amount: 200 }] as never,
    food: [{ item_price: 100, active_quantity: 3 }],
    config: { roomDay, taxPercent: 10, servicePercent: 10 },
  };
  assert.deepEqual(runningSales([], [stay], now), { amount: 3000, count: 1 });
  assert.deepEqual(runningSales([[{ item_price: 50, active_quantity: 1 }]], [stay], now), { amount: 3050, count: 2 });
});
