import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeTicketItems,
  resolvePayloadCode,
  resolvePayloadNumberLine,
  isAgentOnline,
  sanitizeAscii,
  cleanOrderNote,
  joinOrderNotes,
  joinWaiters,
  orderTakenBy,
  type PrintTicketPayload,
} from "./ticket-payload.ts";
import { renderEscPosTicket, renderPlainTextPreview, wrapText } from "./escpos.ts";
import { renderEscPosTicket as renderAgentEscPos } from "../../print-agent/src/escpos.mjs";

function samplePayload(overrides: Partial<PrintTicketPayload> = {}): PrintTicketPayload {
  return {
    kind: "order",
    restaurant_name: "Himalayan Kitchen",
    ticket_id: "11111111-2222-3333-4444-555555555555",
    ot_number: 42,
    prefix: "KOT",
    workstation_id: "ws-kitchen",
    workstation_name: "Kitchen",
    location_label: "Table 5",
    customer_name: null,
    customer_phone: null,
    staff_name: "Aarav",
    bill_number: 108,
    bill_number_pad: 4,
    bill_number_label: "bill",
    printed_at: "2026-12-20T11:30:00.000Z",
    items: [
      { id: "i1", item_name: "Chicken Momo", quantity: 2, notes: null, is_custom: false },
      { id: "i2", item_name: "Chicken Momo", quantity: 1, notes: null, is_custom: false },
      { id: "i3", item_name: "Chicken Momo", quantity: 1, notes: "Extra spicy, no onion", is_custom: false },
      { id: "i4", item_name: "Special Salad", quantity: 1, notes: null, is_custom: true },
    ],
    printer: {
      id: "pr-1",
      name: "Kitchen 80mm",
      driver_type: "os_spooler",
      device_identifier: "XP-80C",
      paper_width_mm: 80,
      copies: 1,
      cut_paper: true,
      beep: false,
    },
    ...overrides,
  };
}

test("mergeTicketItems combines matching items without notes and separates noted or custom lines", () => {
  const merged = mergeTicketItems(samplePayload().items);
  assert.deepEqual(
    merged.map((m) => [m.item_name, m.quantity, m.notes, m.is_custom]),
    [
      ["Chicken Momo", 3, null, false],
      ["Chicken Momo", 1, "Extra spicy, no onion", false],
      ["Special Salad", 1, null, true],
    ]
  );
});

test("resolvePayloadNumberLine prefers workstation OT number, then bill number, then ref", () => {
  assert.deepEqual(resolvePayloadNumberLine(samplePayload()), {
    label: "KOT No",
    value: "KOT-00042",
  });
  assert.deepEqual(resolvePayloadNumberLine(samplePayload({ ot_number: null })), {
    label: "Bill No",
    value: "0108",
  });
  assert.deepEqual(
    resolvePayloadNumberLine(samplePayload({ ot_number: null, bill_number: null })),
    { label: "KOT Ref", value: "KOT-11111111" }
  );
});

test("resolvePayloadCode derives BOT from Bar when prefix is null", () => {
  assert.equal(resolvePayloadCode({ prefix: null, workstation_name: "Bar" }), "BOT");
  assert.equal(resolvePayloadCode({ prefix: "BAOT", workstation_name: "Bakery" }), "BAOT");
  assert.equal(resolvePayloadCode({ prefix: null, workstation_name: "General" }), "OT");
});

test("renderPlainTextPreview outputs 80mm KOT with merged items, notes, and totals", () => {
  const text = renderPlainTextPreview(samplePayload());
  assert.match(text, /Himalayan Kitchen/);
  assert.match(text, /KITCHEN ORDER TICKET/);
  assert.match(text, /Table 5/);
  assert.match(text, /KOT No\s+KOT-00042/);
  assert.match(text, /3x Chicken Momo/);
  assert.match(text, /1x Chicken Momo/);
  assert.match(text, /-> Extra spicy, no onion/);
  assert.match(text, /1x Special Salad \(custom\)/);
  assert.match(text, /Total items: 5/);
});

test("renderPlainTextPreview outputs 58mm void cancellation ticket cleanly", () => {
  const text = renderPlainTextPreview(
    samplePayload({
      kind: "void",
      ot_number: 43,
      items: [{ id: "c1", item_name: "Chicken Momo", quantity: 1, notes: null, is_custom: false }],
      printer: {
        ...samplePayload().printer,
        paper_width_mm: 58,
      },
    })
  );
  assert.match(text, /\*\*\* CANCELLATION \*\*\*/);
  assert.match(text, /CANCEL 1x Chicken Momo/);
  assert.match(text, /Units cancelled: 1/);
  assert.match(text, /Anything not listed here/);
  // Verify divider fits 58mm (32 cols)
  assert.ok(text.includes("-".repeat(32)));
  assert.ok(!text.includes("-".repeat(48)));
});

test("renderEscPosTicket duplicates bytes when copies > 1 and includes init + cut commands", () => {
  const one = renderEscPosTicket(samplePayload());
  const two = renderEscPosTicket(
    samplePayload({
      printer: { ...samplePayload().printer, copies: 2 },
    })
  );
  assert.equal(two.length, one.length * 2);
  // Starts with ESC @ (0x1b 0x40)
  assert.equal(one[0], 0x1b);
  assert.equal(one[1], 0x40);
  // Ends with GS V 66 0 (0x1d 0x56 0x42 0x00)
  assert.deepEqual(Array.from(one.slice(-4)), [0x1d, 0x56, 0x42, 0x00]);
});

test("wrapText and sanitizeAscii enforce printable ASCII and column width", () => {
  assert.equal(sanitizeAscii("Momos — 2× · “Hot”"), 'Momos - 2x - "Hot"');
  const wrapped = wrapText("Grilled Himalayan Chicken Sizzler Platter", 20);
  assert.ok(wrapped.every((line) => line.length <= 20));
});

test("isAgentOnline respects 90s threshold", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  assert.equal(isAgentOnline("2026-12-20T11:59:10.000Z", now), true);
  assert.equal(isAgentOnline("2026-12-20T11:58:00.000Z", now), false);
  assert.equal(isAgentOnline(null, now), false);
});

test("standalone print-agent escpos.mjs matches lib/printing/escpos.ts byte-for-byte", () => {
  const cases = [
    samplePayload(),
    samplePayload({ kind: "void", ot_number: 43, printer: { ...samplePayload().printer, paper_width_mm: 58, copies: 2 } }),
    samplePayload({ kind: "test", items: [] }),
    samplePayload({ waiter_name: "Aarav, QR Order" }),
    samplePayload({ ot_number: null, bill_number: null, session_id: "abcdef12-0000" }),
  ];
  for (const c of cases) {
    assert.deepEqual(Array.from(renderAgentEscPos(c)), Array.from(renderEscPosTicket(c)));
  }
});

test("the ticket ends with who took the order", () => {
  assert.match(renderPlainTextPreview(samplePayload({ waiter_name: "Aarav" })), /Total items: 5\n-+\nWaiter: Aarav$/);
  assert.doesNotMatch(renderPlainTextPreview(samplePayload()), /Waiter/);
});

test("waiter names come from the orders, with guest orders shown as QR Order", () => {
  const staff = { via_qr: false, restaurant_users: { display_name: "Aarav" } };
  const guest = { via_qr: true, restaurant_users: null };
  const deleted = { via_qr: false, restaurant_users: null };
  assert.equal(joinWaiters([staff, guest, staff, deleted].map(orderTakenBy)), "Aarav, QR Order");
  assert.equal(joinWaiters([deleted].map(orderTakenBy)), null);
});

test("without OT or bill numbering the number matches the browser ticket's", () => {
  assert.deepEqual(
    resolvePayloadNumberLine(samplePayload({ ot_number: null, bill_number: null, session_id: "abcdef12-0000" })),
    { label: "KOT No", value: "KOT-ABCDEF12-171500" }
  );
});

test("order notes print at the bottom, above the waiter, one line per order", () => {
  const payload = samplePayload({ waiter_name: "Aarav", order_notes: ["Momo less spicy", "Tea less sugar"] });
  const text = renderPlainTextPreview(payload);
  assert.match(text, /Total items: 5\n-+\nNOTE: Momo less spicy\nNOTE: Tea less sugar\n-+\nWaiter: Aarav/);
  assert.deepEqual(renderEscPosTicket(payload), renderAgentEscPos(payload));
});

test("no note, or a cancellation ticket, prints no NOTE line", () => {
  assert.doesNotMatch(renderPlainTextPreview(samplePayload({ order_notes: [] })), /NOTE/);
  assert.doesNotMatch(renderPlainTextPreview(samplePayload({ kind: "void", order_notes: ["x"] })), /NOTE/);
});

test("a typed order note becomes one short line, or nothing", () => {
  assert.equal(cleanOrderNote("  less spicy\n\n less  sugar "), "less spicy less sugar");
  assert.equal(cleanOrderNote("   "), null);
  assert.equal(cleanOrderNote({ evil: true }), null);
  assert.equal(cleanOrderNote("a".repeat(500))?.length, 200);
  assert.equal(cleanOrderNote("less\u0000spicy \ud83c"), "less spicy");
  assert.ok(cleanOrderNote("a".repeat(199) + "🌶🌶")?.endsWith("🌶"));
  assert.deepEqual(joinOrderNotes(["a", null, "b", "a", undefined]), ["a", "b"]);
});
