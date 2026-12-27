import { test } from "node:test";
import assert from "node:assert/strict";
import { mapWinPrinterHealth } from "./drivers/windows-spooler.mjs";
import { createStatusDebouncer } from "./agent.mjs";

const health = (PrinterStatus, PrinterState, WorkOffline = false) =>
  mapWinPrinterHealth({ PrinterStatus, PrinterState, WorkOffline });

test("normal Windows states are online with no error", () => {
  for (const code of [3, 4, 5]) assert.deepEqual(health(code, 0), { status: "online", error: null });
});

test("specific faults are reported with their reason", () => {
  assert.equal(health(1, 0x10).status, "error");
  assert.match(health(1, 0x10).error, /out of paper/i);
  assert.match(health(1, 0x400000).error, /cover/i);
  assert.match(health(1, 0x8).error, /jam/i);
  assert.match(health(1, 0x1).error, /paused/i);
  // The specific reason wins over the generic error flag.
  assert.match(health(1, 0x2 | 0x10).error, /out of paper/i);
});

test("a generic Windows error stays an error and points at the print queue", () => {
  const h = health(1, 0x2);
  assert.equal(h.status, "error");
  assert.match(h.error, /queue/i);
});

test("status 'Other' without a fault flag is not an error", () => {
  assert.equal(health(1, 0).status, "online");
  assert.equal(health(1, 0x20000).status, "online"); // toner low
});

test("offline printers are offline", () => {
  assert.equal(health(3, 0, true).status, "offline");
  assert.equal(health(1, 0x80).status, "offline");
  assert.equal(health(7, 0).status, "offline");
});

test("one bad check is held back, two in a row are reported, recovery is immediate", () => {
  const shouldReport = createStatusDebouncer();
  assert.equal(shouldReport("p", "online"), true);
  assert.equal(shouldReport("p", "error"), false);
  assert.equal(shouldReport("p", "online"), true);
  assert.equal(shouldReport("p", "error"), false);
  assert.equal(shouldReport("other", "error"), false); // tracked per printer
  assert.equal(shouldReport("p", "offline"), true);
  assert.equal(shouldReport("p", "error"), true);
  assert.equal(shouldReport("p", "online"), true);
});
