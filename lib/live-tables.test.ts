import { test } from "node:test";
import assert from "node:assert/strict";
import { requestsFor, toLiveTables, type RawSession } from "./live-tables.ts";

const table = (id: string, number: string, over = {}) => ({
  id, number, group_id: "g", is_active: true, cleaning_since: null, ...over,
});
const open: RawSession = {
  id: "s1", table_id: "a", status: "active", opened_at: "2026-12-29T05:00:00Z",
  session_orders: [
    { via_qr: false, restaurant_users: { display_name: "Ram" }, session_order_items: [
      { item_price: "200", active_quantity: 3, served_quantity: 1 },
      { item_price: 500, active_quantity: 0, served_quantity: 0 }, // fully cancelled
    ] },
    { via_qr: true, restaurant_users: null, session_order_items: [{ item_price: 50, active_quantity: 1, served_quantity: 1 }] },
  ],
};

test("an open table shows its running bill, what is still to serve, and who took it", () => {
  const [t] = toLiveTables([table("a", "1")], [open], []);
  assert.deepEqual(
    [t.state, t.since, t.items, t.pending, t.total, t.waiter],
    ["active", open.opened_at, 4, 2, 650, "Ram, QR Order"]
  );
});

test("free, cleaning and switched-off tables, in number order", () => {
  const rows = toLiveTables(
    [table("x", "T10"), table("y", "T2", { cleaning_since: "2026-12-29T04:00:00Z" }), table("z", "T3", { is_active: false })],
    [], []
  );
  assert.deepEqual(rows.map((r) => [r.number, r.state]), [["T2", "cleaning"], ["T3", "off"], ["T10", "available"]]);
});

test("an open bill is shown even if the table was switched off or left dirty", () => {
  const [t] = toLiveTables([table("a", "1", { is_active: false, cleaning_since: "x" })], [open], []);
  assert.equal(t.state, "active");
});

test("a QR order waiting for approval flags a free table without opening it", () => {
  const [t] = toLiveTables([table("a", "1")], [{ ...open, status: "pending_activation" }], []);
  assert.deepEqual([t.state, t.total, t.requests], ["available", 0, ["approval"]]);
});

test("requests from an earlier party are ignored", () => {
  const rows = [
    { type: "request_bill", session_id: "old", table_id: "a" },
    { type: "call_waiter", session_id: "s1", table_id: "a" },
    { type: "request_bill", session_id: null, room_id: "r1" },
  ];
  assert.deepEqual(requestsFor(rows, "a", "s1"), ["waiter"]);
  assert.deepEqual(requestsFor(rows, "r1", null), ["bill"]);
});
