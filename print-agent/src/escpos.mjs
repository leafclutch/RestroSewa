// Standalone ESC/POS 58mm/80mm ticket encoder (byte-for-byte parity with lib/printing/escpos.ts).
// Zero external dependencies so print-agent/ can be zipped and deployed standalone on any Windows PC.

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = [ESC, 0x40];
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00];
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01];
const CMD_BOLD_ON = [ESC, 0x45, 0x01];
const CMD_BOLD_OFF = [ESC, 0x45, 0x00];
const CMD_SIZE_NORMAL = [GS, 0x21, 0x00];
const CMD_SIZE_TALL = [GS, 0x21, 0x01];
const CMD_SIZE_DOUBLE = [GS, 0x21, 0x11];
const CMD_FEED_4 = [ESC, 0x64, 0x04];
const CMD_PARTIAL_CUT = [GS, 0x56, 0x42, 0x00];
const CMD_BEEP = [ESC, 0x42, 0x02, 0x02];

export function sanitizeAscii(input) {
  if (!input) return "";
  return String(input)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00D7/g, "x")
    .replace(/\u00B7/g, "-")
    .replace(/\u21B3/g, "->")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function columnsForWidth(paperWidthMm) {
  return paperWidthMm === 58 ? 32 : 48;
}

export function wrapText(text, maxCols) {
  const clean = sanitizeAscii(text);
  if (!clean) return [""];
  if (clean.length <= maxCols) return [clean];

  const words = clean.split(" ");
  const lines = [];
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

export function formatKeyValue(label, value, cols) {
  const l = sanitizeAscii(label);
  const v = sanitizeAscii(value);
  const gap = cols - l.length - v.length;
  if (gap >= 1) {
    return `${l}${" ".repeat(gap)}${v}`;
  }
  return `${l}: ${v}`.slice(0, cols);
}

function defaultTicketCode(name) {
  const m = String(name || "").match(/[A-Za-z]/);
  return `${m ? m[0].toUpperCase() : "K"}OT`;
}

function resolvePayloadCode(payload) {
  const explicit = payload.prefix ? String(payload.prefix).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
  if (explicit) return explicit;
  if (!payload.workstation_name || String(payload.workstation_name).toLowerCase() === "general") return "OT";
  return defaultTicketCode(payload.workstation_name);
}

export function resolvePayloadNumberLine(payload) {
  if (payload.kind === "test") {
    return { label: "Test ID", value: String(payload.ticket_id ?? "TEST").slice(0, 8).toUpperCase() };
  }
  const code = resolvePayloadCode(payload);
  if (payload.ot_number != null) {
    const padded = String(payload.ot_number).padStart(5, "0");
    return { label: `${code} No`, value: `${code}-${padded}` };
  }
  if (payload.bill_number != null) {
    const pad = Number(payload.bill_number_pad ?? 0);
    const val = pad > 0 ? String(payload.bill_number).padStart(pad, "0") : String(payload.bill_number);
    return {
      label: payload.bill_number_label === "order" ? "Order No" : "Bill No",
      value: val,
    };
  }
  if (payload.session_id) {
    // Same derived number as ticketNumber() in bill-ticket.tsx, on Nepal wall-clock time.
    const nepal = new Date(Date.parse(payload.printed_at) + 345 * 60_000);
    if (!Number.isNaN(nepal.getTime())) {
      const hms = nepal.toISOString().slice(11, 19).replace(/:/g, "");
      return { label: `${code} No`, value: `${code}-${payload.session_id.slice(0, 8).toUpperCase()}-${hms}` };
    }
  }
  const ref = String(payload.ticket_id ?? "00000000").replace(/-/g, "").slice(0, 8).toUpperCase();
  return { label: `${code} Ref`, value: `${code}-${ref}` };
}

export function mergeTicketItems(items) {
  const out = [];
  const byKey = new Map();

  for (const item of items || []) {
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const noteKey = String(item.notes ?? "").trim();
    const key = `${String(item.item_name ?? "").trim().toLowerCase()}\u0000${item.is_custom ? "1" : "0"}\u0000${noteKey}`;
    const idx = byKey.get(key);
    if (idx === undefined) {
      byKey.set(key, out.length);
      out.push({
        id: item.id,
        item_name: item.item_name,
        quantity: qty,
        notes: noteKey || null,
        is_custom: Boolean(item.is_custom),
      });
    } else {
      out[idx] = { ...out[idx], quantity: out[idx].quantity + qty };
    }
  }
  return out;
}

export function formatNepalDateTime(isoString) {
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
  constructor() {
    this.chunks = [];
  }

  cmd(bytes) {
    for (const b of bytes) this.chunks.push(b);
    return this;
  }

  text(s) {
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      this.chunks.push(code >= 0x20 && code <= 0x7e ? code : 0x20);
    }
    return this;
  }

  line(s = "") {
    return this.text(s).cmd([LF]);
  }

  divider(cols, ch = "-") {
    return this.cmd(CMD_ALIGN_LEFT).cmd(CMD_BOLD_OFF).cmd(CMD_SIZE_NORMAL).line(ch.repeat(cols));
  }

  build() {
    return new Uint8Array(this.chunks);
  }
}

export function renderEscPosTicket(payload) {
  const paperWidth = payload.printer?.paper_width_mm === 58 ? 58 : 80;
  const cols = columnsForWidth(paperWidth);
  const copies = Math.max(1, Math.min(3, Math.round(payload.printer?.copies ?? 1)));
  const cutPaper = payload.printer?.cut_paper !== false;
  const beep = payload.printer?.beep === true;

  const isVoid = payload.kind === "void";
  const isTest = payload.kind === "test";
  const numberLine = resolvePayloadNumberLine(payload);
  const { date, time } = formatNepalDateTime(payload.printed_at);
  const items = isVoid ? payload.items || [] : mergeTicketItems(payload.items || []);

  const singleCopy = new EscPosBuilder();
  singleCopy.cmd(CMD_INIT);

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

  singleCopy.cmd(CMD_ALIGN_CENTER).cmd(CMD_BOLD_ON).cmd(CMD_SIZE_DOUBLE);
  const locCols = Math.max(12, Math.floor(cols / 2));
  for (const l of wrapText(payload.location_label || "Order", locCols)) {
    singleCopy.line(l);
  }
  singleCopy.cmd(CMD_SIZE_NORMAL).cmd(CMD_BOLD_OFF);

  const custParts = [sanitizeAscii(payload.customer_name), sanitizeAscii(payload.customer_phone)].filter(Boolean);
  if (custParts.length > 0 && !isVoid) {
    singleCopy.cmd(CMD_ALIGN_CENTER);
    for (const l of wrapText(custParts.join(" - "), cols)) {
      singleCopy.line(l);
    }
  }

  singleCopy.cmd(CMD_ALIGN_LEFT).cmd(CMD_BOLD_OFF).cmd(CMD_SIZE_NORMAL);
  singleCopy.line(formatKeyValue(numberLine.label, numberLine.value, cols));
  singleCopy.line(formatKeyValue("Date", date, cols));
  singleCopy.line(formatKeyValue("Time", time, cols));
  if (payload.staff_name) {
    singleCopy.line(formatKeyValue("Staff", payload.staff_name, cols));
  }

  singleCopy.divider(cols);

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

export function renderPlainTextPreview(payload) {
  const bytes = renderEscPosTicket({
    ...payload,
    printer: { ...payload.printer, copies: 1, cut_paper: false, beep: false },
  });
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === ESC || b === GS) {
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
