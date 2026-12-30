import { test } from "node:test";
import assert from "node:assert/strict";
import { otCsvCell, otLocation, parseOtSearch, toOtRow } from "./ot-report.ts";

const opts = { billPad: 0, billLabel: "bill" as const, businessDate: "2026-12-27" };
const base = {
  id: "t1", kind: "order", ot_number: 42, prefix: "KOT", session_id: "abcdef12-0000", printed_at: "2026-12-27T05:00:00Z",
  location_label: null, workstation_id: "w1", workstation_name: "Old kitchen",
  workstations: { name: "Kitchen", ticket_code: null }, restaurant_users: { display_name: "Cashier" },
  sessions: { type: "table", room_id: null, restaurant_tables: { number: "5" }, rooms: null, bill_number: 9 },
  session_order_items: [
    { id: "b", item_name: "Coke", item_price: 100, quantity: 1, cancelled_quantity: 0, order_id: "o2", created_at: "2", session_orders: { via_qr: true, restaurant_users: null } },
    { id: "a", item_name: "Momo", item_price: "200", quantity: 3, cancelled_quantity: 1, order_id: "o1", created_at: "1", session_orders: { via_qr: false, restaurant_users: { display_name: "Aarav" } } },
  ],
  session_order_item_cancellations: [],
};

test("an order ticket keeps what was sent, in order, with who took it", () => {
  const r = toOtRow(base, opts);
  assert.deepEqual(r.number, { label: "KOT No", value: "KOT-00042" });
  assert.equal(r.station, "Kitchen");
  assert.equal(r.location, "Table 5");
  assert.equal(r.waiter, "Aarav, QR Order");
  assert.equal(r.printed_by, "Cashier");
  assert.deepEqual(r.items.map((i) => [i.item_name, i.quantity, i.cancelled]), [["Momo", 3, 1], ["Coke", 1, 0]]);
});

test("an order ticket carries each order's note once", () => {
  const [coke, momo] = base.session_order_items;
  const withNote = (i: typeof coke, notes: string | null) => ({ ...i, session_orders: { ...i.session_orders, notes } });
  const r = toOtRow({ ...base, session_order_items: [withNote(coke, null), withNote(momo, "less spicy"), { ...withNote(momo, "less spicy"), id: "c" }] }, opts);
  assert.deepEqual(r.orderNotes, ["less spicy"]);
  assert.deepEqual(r.notesByOrderId, { o1: "less spicy", o2: null });
});

test("a cancellation ticket lists the cancelled units", () => {
  const r = toOtRow({ ...base, kind: "void", session_order_items: [], session_order_item_cancellations: [
    { id: "c1", qty: 2, cancelled_at: "1", session_order_items: { id: "a", item_name: "Momo", is_custom: false } },
  ] }, opts);
  assert.equal(r.kind, "void");
  assert.deepEqual(r.voidLines.map((l) => [l.item_name, l.qty]), [["Momo", 2]]);
});

test("with numbering off it falls back to the bill number", () => {
  assert.deepEqual(toOtRow({ ...base, ot_number: null }, opts).number, { label: "Bill No", value: "9" });
});

test("a moved ticket says where the paper went", () => {
  const room = { type: "room", room_id: "r", room: "101" };
  assert.equal(otLocation(null, room), "Room 101");
  assert.equal(otLocation("102", room), "Room 102");
  assert.equal(otLocation("T4", room, new Set(["T4"])), "Table T4");
  assert.equal(otLocation("T4", { type: "table", table: "T5" }), "Table T4");
  assert.equal(otLocation(null, { type: "walk_in" }), "Walk-in");
});

test("OT search accepts the full number or just the digits", () => {
  assert.equal(parseOtSearch("KOT-00042"), 42);
  assert.equal(parseOtSearch("42"), 42);
  assert.equal(parseOtSearch("kot"), null);
  assert.equal(parseOtSearch("99999999999"), null);
});

test("CSV cells are quoted and never start a formula", () => {
  assert.equal(otCsvCell('a "b"'), '"a ""b"""');
  assert.equal(otCsvCell("=1+1"), '"\'=1+1"');
  assert.equal(otCsvCell(3), '"3"');
});

test("units cancelled before printing were never on the ticket; later ones were", () => {
  const item = { ...base.session_order_items[1], quantity: 5, cancelled_quantity: 3, session_order_item_cancellations: [
    { qty: 2, cancelled_at: "2026-12-27T04:59:00.123456+00:00" },
    { qty: 1, cancelled_at: "2026-12-27T05:10:00+00:00" },
  ] };
  const [i] = toOtRow({ ...base, session_order_items: [item] }, opts).items;
  assert.deepEqual([i.quantity, i.cancelled], [3, 1]);
});
