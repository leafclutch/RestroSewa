import {
  mergeTicketItems,
  resolvePayloadNumberLine,
  sanitizeAscii,
  type PrintTicketPayload,
} from "./ticket-payload.ts";

// Standard ESC/POS command bytes
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = [ESC, 0x40]; // ESC @ — Initialize printer
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00];
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01];
const CMD_BOLD_ON = [ESC, 0x45, 0x01];
const CMD_BOLD_OFF = [ESC, 0x45, 0x00];
const CMD_SIZE_NORMAL = [GS, 0x21, 0x00]; // 1x1
const CMD_SIZE_TALL = [GS, 0x21, 0x01]; // 1x2 (double height)
const CMD_SIZE_DOUBLE = [GS, 0x21, 0x11]; // 2x2 (double width + double height)
const CMD_FEED_4 = [ESC, 0x64, 0x04]; // Feed 4 lines for cutter clearance
const CMD_PARTIAL_CUT = [GS, 0x56, 0x42, 0x00]; // GS V 66 0 — Feed and partial cut
const CMD_BEEP = [ESC, 0x42, 0x02, 0x02]; // ESC B n t — 2 short beeps (supported by most 80mm thermal printers)

/** Columns per line in Font A for standard 58mm (32) and 80mm (48) thermal rolls. */
export function columnsForWidth(paperWidthMm: 58 | 80): number {
  return paperWidthMm === 58 ? 32 : 48;
}

/** Word-wrap an ASCII line to fit within `maxCols`, returning at least one string. */
export function wrapText(text: string, maxCols: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return [""];
  if (clean.length <= maxCols) return [clean];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxCols) {
      if (current) {
        lines.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxCols) {
        lines.push(word.slice(i, i + maxCols));
      }
      continue;
    }

    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCols) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

/** Format a two-column key/value row within `cols` characters. */
export function formatKeyValue(label: string, value: string, cols: number): string {
  const l = sanitizeAscii(label);
  const v = sanitizeAscii(value);
  const gap = cols - l.length - v.length;
  if (gap >= 1) {
    return `${l}${" ".repeat(gap)}${v}`;
  }
  return `${l}: ${v}`.slice(0, cols);
}

/** Format date & time in Nepal time (UTC+05:45) so tickets match the restaurant's wall clock
 *  regardless of the VPS or PC timezone setting. */
export function formatNepalDateTime(isoString: string): { date: string; time: string } {
  const parsed = new Date(isoString);
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  try {
    const date = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kathmandu",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d);
    const time = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kathmandu",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(d);
    return { date: sanitizeAscii(date), time: sanitizeAscii(time) };
  } catch {
    return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
  }
}

class EscPosBuilder {
  private readonly chunks: number[] = [];

  cmd(bytes: number[]): this {
    for (const b of bytes) this.chunks.push(b);
    return this;
  }

  text(s: string): this {
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      if (code >= 0x20 && code <= 0x7e) {
        this.chunks.push(code);
      } else {
        this.chunks.push(0x20);
      }
    }
    return this;
  }

  line(s = ""): this {
    return this.text(s).cmd([LF]);
  }

  divider(cols: number, ch = "-"): this {
    return this.cmd(CMD_ALIGN_LEFT).cmd(CMD_BOLD_OFF).cmd(CMD_SIZE_NORMAL).line(ch.repeat(cols));
  }

  build(): Uint8Array {
    return new Uint8Array(this.chunks);
  }
}

/**
 * Render a normalized `PrintTicketPayload` into raw ESC/POS bytes for 58mm or 80mm thermal printers.
 * Mirrors the visual hierarchy of `<StationTicket>` and `<VoidTicket>` in `print-tickets.tsx`.
 */
export function renderEscPosTicket(payload: PrintTicketPayload): Uint8Array {
  const paperWidth: 58 | 80 = payload.printer?.paper_width_mm === 58 ? 58 : 80;
  const cols = columnsForWidth(paperWidth);
  const copies = Math.max(1, Math.min(3, Math.round(payload.printer?.copies ?? 1)));
  const cutPaper = payload.printer?.cut_paper !== false;
  const beep = payload.printer?.beep === true;

  const isVoid = payload.kind === "void";
  const isTest = payload.kind === "test";
  const numberLine = resolvePayloadNumberLine(payload);
  const { date, time } = formatNepalDateTime(payload.printed_at);
  const items = isVoid ? payload.items : mergeTicketItems(payload.items);

  const singleCopy = new EscPosBuilder();
  singleCopy.cmd(CMD_INIT);

  // Header
  singleCopy.cmd(CMD_ALIGN_CENTER).cmd(CMD_BOLD_ON).cmd(CMD_SIZE_TALL);
  for (const l of wrapText(payload.restaurant_name || "Restaurant", cols)) {
    singleCopy.line(l);
  }

  singleCopy.cmd(CMD_SIZE_NORMAL).cmd(CMD_BOLD_ON);
  if (isVoid) {
    singleCopy.cmd(CMD_SIZE_TALL).line("*** CANCELLATION ***").cmd(CMD_SIZE_NORMAL);
    singleCopy.line(sanitizeAscii(payload.workstation_name || "General").toUpperCase());
  } else if (isTest) {
    singleCopy.line("*** TEST PRINT ***");
    singleCopy.line(sanitizeAscii(payload.printer?.name || "Thermal Printer"));
  } else {
    const stationTitle = `${sanitizeAscii(payload.workstation_name || "General").toUpperCase()} ORDER TICKET`;
    for (const l of wrapText(stationTitle, cols)) {
      singleCopy.line(l);
    }
    if (payload.is_reprint) {
      singleCopy.line("[REPRINT]");
    }
  }

  singleCopy.divider(cols);

  // Oversized location (Table / Room / Walk-in)
  singleCopy.cmd(CMD_ALIGN_CENTER).cmd(CMD_BOLD_ON).cmd(CMD_SIZE_DOUBLE);
  const locCols = Math.max(12, Math.floor(cols / 2));
  for (const l of wrapText(payload.location_label || "Order", locCols)) {
    singleCopy.line(l);
  }
  singleCopy.cmd(CMD_SIZE_NORMAL).cmd(CMD_BOLD_OFF);

  // Optional walk-in / table customer info
  const custParts = [sanitizeAscii(payload.customer_name), sanitizeAscii(payload.customer_phone)].filter(Boolean);
  if (custParts.length > 0 && !isVoid) {
    singleCopy.cmd(CMD_ALIGN_CENTER);
    for (const l of wrapText(custParts.join(" - "), cols)) {
      singleCopy.line(l);
    }
  }

  // Metadata rows
  singleCopy.cmd(CMD_ALIGN_LEFT).cmd(CMD_BOLD_OFF).cmd(CMD_SIZE_NORMAL);
  singleCopy.line(formatKeyValue(numberLine.label, numberLine.value, cols));
  singleCopy.line(formatKeyValue("Date", date, cols));
  singleCopy.line(formatKeyValue("Time", time, cols));
  if (payload.staff_name) {
    singleCopy.line(formatKeyValue("Staff", payload.staff_name, cols));
  }

  singleCopy.divider(cols);

  // Line items
  if (isTest) {
    singleCopy.cmd(CMD_ALIGN_LEFT);
    singleCopy.line(`Paper Width : ${paperWidth}mm (${cols} cols)`);
    singleCopy.line(`Driver      : ${sanitizeAscii(payload.printer?.driver_type ?? "os_spooler")}`);
    singleCopy.line(`Target      : ${sanitizeAscii(payload.printer?.device_identifier ?? "-")}`);
    singleCopy.line("Status      : Connected & Ready");
  } else if (items.length === 0) {
    singleCopy.cmd(CMD_ALIGN_CENTER).line("No items.");
  } else {
    singleCopy.cmd(CMD_ALIGN_LEFT);
    for (const it of items) {
      const qtyStr = isVoid ? `CANCEL ${it.quantity}x ` : `${it.quantity}x `;
      const customSuffix = it.is_custom ? " (custom)" : "";
      const fullName = `${sanitizeAscii(it.item_name)}${customSuffix}`;
      const indent = " ".repeat(Math.min(qtyStr.length, 10));
      const avail = Math.max(10, cols - qtyStr.length);
      const wrapped = wrapText(fullName, avail);

      singleCopy.cmd(CMD_BOLD_ON).cmd(CMD_SIZE_TALL);
      singleCopy.line(`${qtyStr}${wrapped[0]}`);
      for (let i = 1; i < wrapped.length; i++) {
        singleCopy.line(`${indent}${wrapped[i]}`);
      }
      singleCopy.cmd(CMD_SIZE_NORMAL).cmd(CMD_BOLD_OFF);

      if (it.notes) {
        const notePrefix = `${" ".repeat(Math.min(qtyStr.length, 4))}-> `;
        const noteWrapped = wrapText(it.notes, Math.max(10, cols - notePrefix.length));
        for (let i = 0; i < noteWrapped.length; i++) {
          const pfx = i === 0 ? notePrefix : " ".repeat(notePrefix.length);
          singleCopy.line(`${pfx}${noteWrapped[i]}`);
        }
      }
    }
  }

  singleCopy.divider(cols);

  // Footer
  singleCopy.cmd(CMD_ALIGN_CENTER).cmd(CMD_BOLD_OFF).cmd(CMD_SIZE_NORMAL);
  if (isVoid) {
    const totalCancelled = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    singleCopy.line(`Units cancelled: ${totalCancelled}`);
    for (const l of wrapText("Anything not listed here is still wanted.", cols)) {
      singleCopy.line(l);
    }
  } else if (isTest) {
    singleCopy.line("HRestroSewa Auto Print OK");
  } else {
    const totalItems = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    singleCopy.line(`Total items: ${totalItems}`);
    if (payload.order_notes?.length) {
      singleCopy.divider(cols).cmd(CMD_BOLD_ON);
      for (const note of payload.order_notes) {
        for (const l of wrapText(`NOTE: ${note}`, cols)) singleCopy.line(l);
      }
      singleCopy.cmd(CMD_BOLD_OFF);
    }
    if (payload.waiter_name) {
      singleCopy.divider(cols).cmd(CMD_BOLD_ON);
      for (const l of wrapText(`Waiter: ${payload.waiter_name}`, cols)) singleCopy.line(l);
      singleCopy.cmd(CMD_BOLD_OFF);
    }
  }

  singleCopy.cmd(CMD_FEED_4);
  if (beep) singleCopy.cmd(CMD_BEEP);
  if (cutPaper) singleCopy.cmd(CMD_PARTIAL_CUT);

  const one = singleCopy.build();
  if (copies === 1) return one;

  const combined = new Uint8Array(one.length * copies);
  for (let i = 0; i < copies; i++) {
    combined.set(one, i * one.length);
  }
  return combined;
}

/** Human-readable plain-text preview (useful for virtual printer / dry-run logs & tests). */
export function renderPlainTextPreview(payload: PrintTicketPayload): string {
  const bytes = renderEscPosTicket({
    ...payload,
    printer: { ...payload.printer, copies: 1, cut_paper: false, beep: false },
  });
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === ESC || b === GS) {
      // Skip 2-byte or 3-byte ESC/POS control sequences in plain-text preview
      const next = bytes[i + 1];
      if (b === ESC && next === 0x40) {
        i += 1;
      } else if (b === ESC && next === 0x42) {
        i += 3;
      } else {
        i += 2;
      }
      continue;
    }
    if (b === LF || (b >= 0x20 && b <= 0x7e)) {
      out += String.fromCharCode(b);
    }
  }
  return out.trimEnd();
}
