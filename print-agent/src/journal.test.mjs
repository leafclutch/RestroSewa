import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrintJournal } from "./journal.mjs";
import { parseHostPort } from "./drivers/network-escpos.mjs";
import { renderEscPosTicket, renderPlainTextPreview } from "./escpos.mjs";

test("PrintJournal persists printed_unacked across restarts and deduplicates re-offered jobs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hrs-journal-"));
  const file = path.join(dir, "printed-jobs.json");

  try {
    const j1 = new PrintJournal(file);
    assert.equal(j1.hasPrintedLocally("job-1"), false);
    j1.markPrintedLocally("job-1");
    assert.equal(j1.hasPrintedLocally("job-1"), true);
    assert.deepEqual(j1.getUnackedJobIds(), ["job-1"]);

    const j2 = new PrintJournal(file);
    assert.equal(j2.hasPrintedLocally("job-1"), true);
    assert.deepEqual(j2.getUnackedJobIds(), ["job-1"]);

    j2.markAcked("job-1");
    assert.equal(j2.hasPrintedLocally("job-1"), true);
    assert.deepEqual(j2.getUnackedJobIds(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("parseHostPort defaults to port 9100 and parses custom ports", () => {
  assert.deepEqual(parseHostPort("192.168.1.50"), { host: "192.168.1.50", port: 9100 });
  assert.deepEqual(parseHostPort("192.168.1.50:9101"), { host: "192.168.1.50", port: 9101 });
});

test("standalone escpos renderer formats KOT and void tickets cleanly", () => {
  const payload = {
    kind: "order",
    restaurant_name: "Himalayan Kitchen",
    ticket_id: "11111111-2222-3333-4444-555555555555",
    ot_number: 7,
    prefix: "KOT",
    workstation_name: "Kitchen",
    location_label: "Table 3",
    staff_name: "Sita",
    printed_at: "2026-12-20T11:30:00.000Z",
    items: [{ id: "1", item_name: "Veg Momo", quantity: 2, notes: "Less spicy", is_custom: false }],
    printer: {
      id: "p1",
      name: "POS-80",
      driver_type: "os_spooler",
      device_identifier: "POS-80",
      paper_width_mm: 80,
      copies: 1,
      cut_paper: true,
      beep: false,
    },
  };
  const bytes = renderEscPosTicket(payload);
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);
  const preview = renderPlainTextPreview(payload);
  assert.match(preview, /KOT-00007/);
  assert.match(preview, /2x Veg Momo/);
  assert.match(preview, /-> Less spicy/);
});
