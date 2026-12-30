import { formatBillNumber, billNumberLabel } from "../billing/bill-number.ts";
import { formatOtNumber } from "../billing/ot-number.ts";
import { defaultTicketCode } from "../workstations/ticket-code.ts";

export type PrintDriverType = "os_spooler" | "network_escpos";

export type PrintJobType = "kot" | "void" | "test" | "reprint";

export type PrintJobStatus =
  | "pending"
  | "processing"
  | "printed"
  | "failed"
  | "retry_required"
  | "cancelled"
  | "expired";

export type PrintTicketItem = {
  id: string;
  item_name: string;
  quantity: number;
  notes?: string | null;
  is_custom?: boolean;
};

export type PrintTargetInfo = {
  id: string;
  name: string;
  driver_type: PrintDriverType;
  device_identifier: string;
  paper_width_mm: 58 | 80;
  copies: number;
  cut_paper: boolean;
  beep: boolean;
};

/**
 * Immutable snapshot stored in `print_jobs.payload` and consumed by the Local Print Agent.
 * Deliberately excludes prices/financials — carries only what prints on a kitchen/bar docket.
 */
export type PrintTicketPayload = {
  kind: "order" | "void" | "test";
  restaurant_name: string;
  ticket_id?: string | null;
  ot_number?: number | null;
  prefix?: string | null;
  workstation_id?: string | null;
  workstation_name: string;
  location_label: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  staff_name?: string | null;
  /** Who took the order(s), printed at the foot of a KOT/BOT; "QR Order" for a guest order. */
  waiter_name?: string | null;
  /** The notes typed when ordering ("less spicy"), one per order, printed above the waiter. */
  order_notes?: string[];
  session_id?: string | null;
  bill_number?: number | null;
  bill_number_pad?: number;
  bill_number_label?: "bill" | "order";
  printed_at: string;
  items: PrintTicketItem[];
  printer: PrintTargetInfo;
  is_reprint?: boolean;
};

export const AGENT_ONLINE_THRESHOLD_MS = 90_000;

export function isAgentOnline(lastSeenAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!lastSeenAt) return false;
  const ts = Date.parse(lastSeenAt);
  if (Number.isNaN(ts)) return false;
  return nowMs - ts <= AGENT_ONLINE_THRESHOLD_MS;
}

/** Merge identical dishes with identical notes so multi-line rounds print as one quantity row,
 *  mirroring `<StationTicket>` in `print-tickets.tsx`. */
export function mergeTicketItems(items: PrintTicketItem[]): PrintTicketItem[] {
  const out: PrintTicketItem[] = [];
  const byKey = new Map<string, number>();

  for (const item of items) {
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const noteKey = (item.notes ?? "").trim();
    const key = `${item.item_name.trim().toLowerCase()}\u0000${item.is_custom ? "1" : "0"}\u0000${noteKey}`;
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

/** Resolve the docket code ("KOT", "BOT", "OT", ...) from payload prefix or workstation name. */
export function resolvePayloadCode(payload: Pick<PrintTicketPayload, "prefix" | "workstation_name">): string {
  const explicit = payload.prefix?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (explicit) return explicit;
  if (!payload.workstation_name || payload.workstation_name.toLowerCase() === "general") return "OT";
  return defaultTicketCode(payload.workstation_name);
}

/** Resolve the exact number line matching `SessionPrintButtons.numberLine`. */
export function resolvePayloadNumberLine(
  payload: Pick<
    PrintTicketPayload,
    "kind" | "prefix" | "workstation_name" | "ot_number" | "bill_number" | "bill_number_pad" | "bill_number_label" | "ticket_id" | "session_id"
  > & { printed_at?: string }
): { label: string; value: string } {
  if (payload.kind === "test") {
    return { label: "Test ID", value: (payload.ticket_id ?? "TEST").slice(0, 8).toUpperCase() };
  }
  const code = resolvePayloadCode(payload);
  if (payload.ot_number != null) {
    return { label: `${code} No`, value: formatOtNumber(code, payload.ot_number) };
  }
  if (payload.bill_number != null) {
    return {
      label: billNumberLabel(payload.bill_number_label ?? "bill"),
      value: formatBillNumber(payload.bill_number, payload.bill_number_pad ?? 0),
    };
  }
  if (payload.session_id) {
    // Same derived number as ticketNumber() in bill-ticket.tsx, on Nepal wall-clock time.
    const nepal = new Date(Date.parse(payload.printed_at ?? "") + 345 * 60_000);
    if (!Number.isNaN(nepal.getTime())) {
      const hms = nepal.toISOString().slice(11, 19).replace(/:/g, "");
      return { label: `${code} No`, value: `${code}-${payload.session_id.slice(0, 8).toUpperCase()}-${hms}` };
    }
  }
  const ref = (payload.ticket_id ?? "00000000").replace(/-/g, "").slice(0, 8).toUpperCase();
  return { label: `${code} Ref`, value: `${code}-${ref}` };
}

export const QR_ORDER_LABEL = "QR Order";

/** Who took one order. Null when the staff account no longer exists. */
export function orderTakenBy(order: {
  via_qr?: boolean | null;
  restaurant_users?: { display_name: string | null } | null;
}): string | null {
  return order.via_qr ? QR_ORDER_LABEL : order.restaurant_users?.display_name ?? null;
}

/** One line for a ticket that may cover several orders: each name once, in order. */
export function joinWaiters(names: (string | null | undefined)[]): string | null {
  return [...new Set(names.filter(Boolean))].join(", ") || null;
}

export const ORDER_NOTE_MAX = 200;

/** A typed order note as one trimmed line. Guests can post anything, so never trust the type. */
export function cleanOrderNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // By character, not code unit: half an emoji, or a NUL, would make the database refuse the order.
  const line = raw.replace(/[\s\p{Cc}\p{Cs}]+/gu, " ").trim();
  return [...line].slice(0, ORDER_NOTE_MAX).join("").trim() || null;
}

/** The notes for a ticket that may cover several orders: each once, in order. */
export function joinOrderNotes(notes: (string | null | undefined)[]): string[] {
  return [...new Set(notes.filter((n): n is string => !!n))];
}

/** Format a session's human-readable location label identically to `print-tickets.tsx`. */
export function formatSessionLocationLabel(opts: {
  tableNumber?: string | null;
  roomNumber?: string | null;
  sessionType?: string | null;
}): string {
  if (opts.tableNumber) return `Table ${opts.tableNumber}`;
  if (opts.roomNumber) return `Room ${opts.roomNumber}`;
  if (opts.sessionType === "walk_in") return "Walk-in";
  return "Order";
}

/** Strip/replace non-ASCII punctuation with clean ESC/POS-safe English ASCII. */
export function sanitizeAscii(input: string | null | undefined): string {
  if (!input) return "";
  return input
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

export function isTerminalJobStatus(status: PrintJobStatus): boolean {
  return status === "printed" || status === "cancelled";
}

export function isRetryableJobStatus(status: PrintJobStatus): boolean {
  return status === "failed" || status === "retry_required" || status === "expired" || status === "cancelled";
}
