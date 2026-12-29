import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTicketLayout, encodeRasterTicket, renderTicketPixels } from "./ticket-image.mjs";

const payload = (over = {}) => ({
  kind: "order",
  restaurant_name: "Himalayan Kitchen",
  prefix: "KOT",
  ot_number: 42,
  workstation_name: "Kitchen",
  location_label: "Table 5",
  staff_name: "Aarav",
  waiter_name: "Aarav",
  printed_at: "2026-12-20T11:30:00.000Z",
  items: [
    { id: "1", item_name: "Chicken Momo", quantity: 2 },
    { id: "2", item_name: "Chicken Momo", quantity: 1, notes: "no onion" },
  ],
  printer: { paper_width_mm: 80, copies: 1, cut_paper: true },
  ...over,
});
const texts = (p) =>
  buildTicketLayout(p).rows.filter((r) => r.cells).map((r) => r.cells.flatMap((c) => c.runs.map((x) => x.text)).join("|"));

test("order ticket layout ends with the waiter", () => {
  assert.deepEqual(texts(payload()), [
    "Himalayan Kitchen", "KITCHEN ORDER TICKET", "Table 5", "KOT No|KOT-00042", "Date|20 Dec 2026",
    "Time|5:15 pm", "Staff|Aarav", "2\u00d7|Chicken Momo", "1\u00d7|Chicken Momo", "\u21b3 no onion",
    "Total items: 3", "Waiter: Aarav",
  ]);
});

test("order notes sit between the total and the waiter", () => {
  assert.deepEqual(texts(payload({ order_notes: ["less spicy", "less sugar"] })).slice(-4), [
    "Total items: 3", "NOTE: less spicy", "NOTE: less sugar", "Waiter: Aarav",
  ]);
  assert.ok(!texts(payload({ kind: "void", order_notes: ["x"] })).some((t) => t.includes("NOTE")));
});

test("raster encoding covers every row, inverts pixels, and repeats per copy", () => {
  const out = encodeRasterTicket(Buffer.alloc(72 * 200, 0xff), 576, { copies: 1 });
  assert.equal(out.length, 5 + 2 * 8 + 72 * 200 + 3 + 4);
  assert.deepEqual([...out.subarray(5, 13)], [0x1d, 0x76, 0x30, 0, 72, 0, 128, 0]);
  assert.equal(out[13], 0);
  assert.deepEqual([...out.subarray(-4)], [0x1d, 0x56, 0x42, 0]);
  assert.equal(encodeRasterTicket(Buffer.alloc(72), 576, { copies: 2 }).length, 2 * (5 + 8 + 72 + 3 + 4));
});

test("tickets are drawn at the print head's width", { skip: process.platform !== "win32" }, async () => {
  for (const [roll, dots] of [[80, 576], [58, 384]]) {
    const layout = buildTicketLayout(payload({ printer: { paper_width_mm: roll } }));
    const pixels = await renderTicketPixels(layout);
    assert.equal(layout.widthDots, dots);
    assert.equal(pixels.length % (dots / 8), 0);
    assert.ok(pixels.some((b) => b !== 0xff), "nothing was drawn");
  }
});
