import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateRepayments, creditBeforeBill } from "./credits.ts";

const bill = (n: number, at: string, bill_amount: number, paid_amount: number, down_payment = 0) => ({
  id: `b${n}`, credit_number: `CR-${n}`, seq_no: n, created_at: at, bill_amount, down_payment, paid_amount,
});
const pay = (id: string, at: string, amount: number, discount_amount = 0) => ({ id, created_at: at, amount, discount_amount });

test("previous credit 1,500, then eats 2,000 and pays 1,000: total credit is 2,500", () => {
  const before = creditBeforeBill({ seq_no: 2, created_at: "2026-12-30T10:00:00Z" }, 0,
    [{ seq_no: 1, bill_amount: 1500, down_payment: 0 }, { seq_no: 2, bill_amount: 2000, down_payment: 1000 }], []);
  assert.equal(before, 1500);
  assert.equal(before + (2000 - 1000), 2500);
});

test("later repayments, later bills and later backdated charges never change an old bill", () => {
  const before = creditBeforeBill({ seq_no: 2, created_at: "2026-12-30T10:00:00Z" }, 0,
    [
      { seq_no: 1, bill_amount: 1500, down_payment: 0 },
      { seq_no: 2, bill_amount: 2000, down_payment: 1000 },
      { seq_no: 3, bill_amount: 700, down_payment: 0 }, // e.g. a charge dated last month, entered today
    ],
    [{ created_at: "2026-12-31T10:00:00Z", amount: 2500, discount_amount: 0 }]);
  assert.equal(before, 1500);
});

test("opening balance counts; earlier repayments and discounts come off", () => {
  const before = creditBeforeBill({ seq_no: 2, created_at: "2026-12-30T10:00:00Z" }, 1000,
    [{ seq_no: 1, bill_amount: 500, down_payment: 100 }],
    [{ created_at: "2026-12-01T10:00:00Z", amount: 300, discount_amount: 10 }]);
  assert.equal(before, 1090);
});

test("a repayment is split over the oldest bills first", () => {
  const out = allocateRepayments(
    [bill(303, "2026-12-21T13:33:39Z", 4230, 1395), bill(298, "2026-12-21T07:24:17Z", 605, 605)],
    [pay("p", "2026-12-25T07:27:02Z", 2000)],
  );
  assert.deepEqual(out?.get("p"), {
    bills: [
      { credit_id: "b298", credit_number: "CR-298", amount: 605 },
      { credit_id: "b303", credit_number: "CR-303", amount: 1395 },
    ],
    opening: 0,
  });
});

test("a payment never lands on a bill made after it; the rest is opening balance", () => {
  const out = allocateRepayments(
    [bill(1, "2026-10-29T00:00:00Z", 460, 0)],
    [pay("p", "2026-10-16T00:00:00Z", 8280)],
  );
  assert.deepEqual(out?.get("p"), { bills: [], opening: 8280 });
});

test("a discount clears debt too, and a down payment is not owed again", () => {
  const out = allocateRepayments(
    [bill(1, "2026-10-01T00:00:00Z", 510, 510, 200)],
    [pay("p", "2026-10-02T00:00:00Z", 300, 10)],
  );
  assert.equal(out?.get("p")?.bills[0].amount, 310);
});

test("no breakdown when the replay disagrees with the stored figures", () => {
  assert.equal(
    allocateRepayments([bill(1, "2026-10-01T00:00:00Z", 500, 0)], [pay("p", "2026-10-02T00:00:00Z", 100)]),
    null,
  );
});
