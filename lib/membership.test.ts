import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePhone,
  parseDateOfBirth,
  validateApplication,
  applicationOutcome,
  membershipDiscount,
  resolveMembershipDiscount,
  membershipDiscountLabel,
} from "./membership.ts";

test("normalizePhone", () => {
  assert.equal(normalizePhone("98-4123 4567"), "9841234567");
  assert.equal(normalizePhone("+977 9841234567"), "9841234567");
  assert.equal(normalizePhone("01-4412345"), "014412345");
});

test("parseDateOfBirth", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  assert.equal(parseDateOfBirth("", now), null);
  assert.equal(parseDateOfBirth("  ", now), null);
  assert.equal(parseDateOfBirth("1990-05-17", now), "1990-05-17");
  assert.equal(parseDateOfBirth("2026-12-08", now), "2026-12-08");
  assert.equal(parseDateOfBirth("2026-12-09", now), undefined);
  assert.equal(parseDateOfBirth("2023-02-30", now), undefined);
  assert.equal(parseDateOfBirth("17/05/1990", now), undefined);
  assert.equal(parseDateOfBirth("abc", now), undefined);
});

test("validateApplication", () => {
  const ok = { name: "Ram", phone: "9841234567", email: "a@b.co" };
  assert.equal(validateApplication(ok), null);
  assert.notEqual(validateApplication({ ...ok, name: "" }), null);
  assert.notEqual(validateApplication({ ...ok, phone: "" }), null);
  assert.notEqual(validateApplication({ ...ok, email: "nope" }), null);
});

test("applicationOutcome", () => {
  assert.deepEqual(applicationOutcome(null, false, false), { action: "create", status: "pending" });
  assert.deepEqual(applicationOutcome(null, true, false), { action: "create", status: "active" });
  assert.deepEqual(applicationOutcome(null, false, true), { action: "create", status: "active" });
  assert.deepEqual(applicationOutcome("rejected", false, false), { action: "reopen", status: "pending" });
  assert.deepEqual(applicationOutcome("rejected", false, true), { action: "reopen", status: "active" });
  for (const s of ["pending", "active", "suspended"] as const) {
    assert.deepEqual(applicationOutcome(s, true, false), { action: "none", status: s });
    assert.deepEqual(applicationOutcome(s, false, true), { action: "none", status: s });
  }
});

test("membershipDiscount", () => {
  assert.equal(membershipDiscount(1234, 10), 123.4);
  assert.equal(membershipDiscount(99.99, 12.5), 12.5);
});

test("resolveMembershipDiscount", () => {
  const ctx = { restaurantId: "r1", enabled: true, percent: 10, base: 1000 };
  assert.equal(resolveMembershipDiscount(null, ctx).ok, false);
  for (const status of ["suspended", "pending", "rejected"] as const) {
    assert.equal(resolveMembershipDiscount({ status, restaurant_id: "r1" }, ctx).ok, false);
  }
  assert.equal(resolveMembershipDiscount({ status: "active", restaurant_id: "r2" }, ctx).ok, false);
  assert.equal(resolveMembershipDiscount({ status: "active", restaurant_id: "r1" }, { ...ctx, enabled: false }).ok, false);
  assert.deepEqual(resolveMembershipDiscount({ status: "active", restaurant_id: "r1" }, ctx), {
    ok: true,
    discount: membershipDiscount(1000, 10),
  });
});

test("membershipDiscountLabel prints the % relative to the base it was taken of", () => {
  assert.equal(membershipDiscountLabel(100, 1000), "Discount 10% (Membership discount)");
  // room bill: 10% of a 500 food total on a 2,500 folio must read 10%, not 2%
  assert.equal(membershipDiscountLabel(50, 500), "Discount 10% (Membership discount)");
  assert.equal(membershipDiscountLabel(0, 0), "Discount 0% (Membership discount)");
});
