// Draws a ticket as an image so an auto-printed KOT/BOT looks the same as one printed from
// the browser. The printer's built-in text font cannot match it.
//
// The layout below mirrors <StationTicket> and <VoidTicket> in
// app/(employee)/employee/session/(split)/[id]/_components/print-tickets.tsx, and the page
// geometry mirrors bill-ticket.tsx. Change them together.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { formatNepalDateTime, mergeTicketItems, resolvePayloadNumberLine } from "./escpos.mjs";

const execFileAsync = promisify(execFile);
const RENDER_SCRIPT = fileURLToPath(new URL("./drivers/render-ticket.ps1", import.meta.url));

const DOTS_PER_MM = 8; // 203 dpi
const GEOMETRY = {
  58: { widthMm: 48, paddingMm: 2, fontPx: 11 },
  80: { widthMm: 72, paddingMm: 3, fontPx: 12 },
};
const PX_PER_MM = 96 / 25.4;
const CONSOLAS_ADVANCE = 0.55; // glyph width / font size
const MAX_BAND_ROWS = 128; // small bands, for printers with little image memory

export function buildTicketLayout(payload) {
  const roll = payload.printer?.paper_width_mm === 58 ? 58 : 80;
  const geo = GEOMETRY[roll];
  const rows = [];

  const run = (text, style = {}) => ({ text: String(text), size: geo.fontPx, bold: false, italic: false, spacing: 0, ...style });
  const cell = (runs, x = 0, align = "left") => ({ runs, x, align });
  const center = (text, style, mt = 0, mb = 0) =>
    rows.push({ type: "cells", mt, mb, cells: [cell([run(text, style)], 0, "center")] });
  const line = (label, value, style) =>
    rows.push({ type: "line", mt: 0, mb: 0, cells: [cell([run(label, style)]), cell([run(value, style)])] });
  const divider = () => rows.push({ type: "divider", mt: 8, mb: 8 });

  const isVoid = payload.kind === "void";
  const isTest = payload.kind === "test";
  const station = String(payload.workstation_name || "General").toUpperCase();
  const number = resolvePayloadNumberLine(payload);
  const { date, time } = formatNepalDateTime(payload.printed_at);

  center(payload.restaurant_name || "Restaurant", { bold: true, size: 15 });
  if (isVoid) {
    center("*** CANCELLATION ***", { bold: true, size: 15, spacing: 1 }, 2);
    center(station, { bold: true, spacing: 1 }, 2);
  } else if (isTest) {
    center("*** TEST PRINT ***", { bold: true, spacing: 1 }, 2);
    center(payload.printer?.name || "Thermal Printer", {}, 2);
  } else {
    center(`${station} ORDER TICKET`, { bold: true, spacing: 1 }, 2);
  }
  if (payload.is_reprint) center("[REPRINT]", { bold: true });

  divider();
  center(payload.location_label || "Order", { bold: true, size: 20 }, 2, 6);
  const customer = [payload.customer_name, payload.customer_phone].filter(Boolean).join(" \u00b7 ");
  if (customer && !isVoid) center(customer, { size: 12 }, 0, 4);

  line(number.label, number.value);
  line("Date", date);
  line("Time", time);
  if (payload.staff_name) line("Staff", payload.staff_name);
  divider();

  if (isTest) {
    line("Paper Width", `${roll}mm`);
    line("Target", payload.printer?.device_identifier ?? "-");
    divider();
    center("HRestroSewa Auto Print OK", { size: 11 });
  } else {
    const items = isVoid ? payload.items || [] : mergeTicketItems(payload.items || []);
    if (items.length === 0) center("No items.");
    for (const it of items) {
      const cells = [];
      let x = 0;
      const column = (text, minWidth) => {
        cells.push(cell([run(text, { bold: true, size: 15 })], x));
        x += Math.max(minWidth, text.length * 15 * CONSOLAS_ADVANCE) + 8;
      };
      if (isVoid) column("CANCEL", 62);
      column(`${it.quantity}\u00d7`, 28);
      const name = [run(it.item_name)];
      if (it.is_custom) name.push(run(" (custom)", { size: 11, bold: true }));
      cells.push(cell(name, x));
      rows.push({ type: "cells", mt: 4, mb: 0, cells });
      if (it.notes) {
        rows.push({ type: "cells", mt: 0, mb: 0, cells: [cell([run(`\u21b3 ${it.notes}`, { italic: true })], 36)] });
      }
    }
    divider();
    const total = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    if (isVoid) {
      center(`Units cancelled: ${total}`, { size: 11 });
      center("Anything not listed here is still wanted.", { size: 11 }, 2);
    } else {
      center(`Total items: ${total}`, { size: 11 });
      if (payload.order_notes?.length) {
        divider();
        for (const note of payload.order_notes) {
          rows.push({ type: "cells", mt: 0, mb: 0, cells: [cell([run(`NOTE: ${note}`, { bold: true })])] });
        }
      }
      if (payload.waiter_name) {
        divider();
        rows.push({ type: "cells", mt: 0, mb: 0, cells: [cell([run(`Waiter: ${payload.waiter_name}`, { bold: true })])] });
      }
    }
  }

  return {
    widthDots: geo.widthMm * DOTS_PER_MM,
    scale: DOTS_PER_MM / PX_PER_MM,
    padding: geo.paddingMm * PX_PER_MM,
    lineHeight: 1.45,
    rows,
  };
}

/** Wrap packed pixel rows (1 = white) in ESC/POS raster commands, plus feed, beep and cut. */
export function encodeRasterTicket(pixels, widthDots, printer = {}) {
  const stride = widthDots / 8;
  const parts = [Buffer.from([0x1b, 0x40, 0x1b, 0x61, 0x00])]; // init, align left
  const height = Math.floor(pixels.length / stride);
  for (let y = 0; y < height; y += MAX_BAND_ROWS) {
    const n = Math.min(MAX_BAND_ROWS, height - y);
    parts.push(Buffer.from([0x1d, 0x76, 0x30, 0x00, stride & 0xff, stride >> 8, n & 0xff, n >> 8]));
    parts.push(Buffer.from(pixels.subarray(y * stride, (y + n) * stride)).map((b) => b ^ 0xff));
  }
  parts.push(Buffer.from([0x1b, 0x64, 0x04]));
  if (printer.beep === true) parts.push(Buffer.from([0x1b, 0x42, 0x02, 0x02]));
  if (printer.cut_paper !== false) parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
  const one = Buffer.concat(parts);
  const copies = Math.max(1, Math.min(3, Math.round(printer.copies ?? 1)));
  return Buffer.concat(Array(copies).fill(one));
}

export async function renderTicketPixels(layout) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hrestrosewa-ticket-"));
  const layoutFile = path.join(dir, "layout.json");
  const outFile = path.join(dir, "pixels.bin");
  try {
    fs.writeFileSync(layoutFile, JSON.stringify(layout), "utf8");
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", RENDER_SCRIPT, "-LayoutFile", layoutFile, "-OutFile", outFile],
      { timeout: 10_000, windowsHide: true }
    );
    return fs.readFileSync(outFile);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function renderImageTicket(payload) {
  const layout = buildTicketLayout(payload);
  const pixels = await renderTicketPixels(layout);
  return encodeRasterTicket(pixels, layout.widthDots, payload.printer);
}
