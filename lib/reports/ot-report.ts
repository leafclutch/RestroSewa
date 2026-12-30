import { cancelledBeforePrint, frozenLocation } from "../printing/issued-ticket.ts";
import { joinOrderNotes, joinWaiters, orderTakenBy, resolvePayloadNumberLine } from "../printing/ticket-payload.ts";
import { ticketCodeOf } from "../workstations/ticket-code.ts";

export type OtItem = {
  id: string;
  item_name: string;
  item_price: number;
  /** What the ticket said: the order less anything cancelled before it was printed.
   *  A later cancellation is counted in `cancelled`, not taken off. */
  quantity: number;
  cancelled: number;
  notes: string | null;
  is_custom: boolean;
  order_id: string;
};

export type OtVoidLine = {
  cancellation_id: string;
  item_id: string;
  item_name: string;
  qty: number;
  workstation_id: string | null;
  workstation_name: string | null;
  is_custom: boolean;
};

export type OtRow = {
  id: string;
  kind: "order" | "void";
  /** KOT, BOT, … */
  code: string;
  number: { label: string; value: string };
  station: string;
  printed_at: string;
  business_date: string;
  location: string;
  session_type: string;
  customer_name: string | null;
  customer_phone: string | null;
  printed_by: string | null;
  waiter: string | null;
  waiterByOrderId: Record<string, string | null>;
  /** Notes typed when ordering, for the whole order rather than one dish. */
  orderNotes: string[];
  notesByOrderId: Record<string, string | null>;
  items: OtItem[];
  voidLines: OtVoidLine[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/** Where a ticket's paper went. See frozenLocation for `tableLabels`. */
export function otLocation(
  frozen: string | null,
  session: { type?: string | null; room_id?: string | null; table?: string | null; room?: string | null },
  tableLabels: ReadonlySet<string> = new Set()
): string {
  if (frozen) return frozenLocation(frozen, !!session.room_id, tableLabels);
  if (session.table) return `Table ${session.table}`;
  if (session.room) return `Room ${session.room}`;
  return session.type === "walk_in" ? "Walk-in" : "—";
}

/** One database ticket, with its embeds, as the report shows and prints it. */
export function toOtRow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: any,
  opts: {
    billPad: number;
    billLabel: "bill" | "order";
    businessDate: string;
    tableLabels?: ReadonlySet<string>;
  }
): OtRow {
  const session = one(t.sessions) ?? {};
  const live = one(t.workstations);
  const code = t.prefix ? String(t.prefix).toUpperCase() : live ? ticketCodeOf(live) : "OT";
  const station = live?.name ?? t.workstation_name ?? "General";
  const byTime = (a: { created_at: string; id: string }, b: { created_at: string; id: string }) =>
    a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1;

  const waiterByOrderId: Record<string, string | null> = {};
  const notesByOrderId: Record<string, string | null> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items: OtItem[] = [...((t.session_order_items ?? []) as any[])].sort(byTime).map((i) => {
    const order = one(i.session_orders) ?? {};
    waiterByOrderId[i.order_id] = orderTakenBy(order);
    notesByOrderId[i.order_id] = order.notes ?? null;
    const beforePrint = cancelledBeforePrint(i.session_order_item_cancellations, t.printed_at);
    return {
      id: i.id,
      item_name: i.item_name,
      item_price: Number(i.item_price ?? 0),
      quantity: Number(i.quantity ?? 0) - beforePrint,
      cancelled: Number(i.cancelled_quantity ?? 0) - beforePrint,
      notes: i.notes ?? null,
      is_custom: !!i.is_custom,
      order_id: i.order_id,
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const voidLines: OtVoidLine[] = [...((t.session_order_item_cancellations ?? []) as any[])]
    .sort((a, b) => (a.cancelled_at < b.cancelled_at ? -1 : a.cancelled_at > b.cancelled_at ? 1 : 0))
    .map((c) => {
      const item = one(c.session_order_items);
      return {
        cancellation_id: c.id,
        item_id: item?.id ?? "",
        item_name: item?.item_name ?? "Item",
        qty: Number(c.qty ?? 0),
        workstation_id: t.workstation_id ?? null,
        workstation_name: station,
        is_custom: !!item?.is_custom,
      };
    });

  return {
    id: t.id,
    kind: t.kind === "void" ? "void" : "order",
    code,
    number: resolvePayloadNumberLine({
      kind: t.kind === "void" ? "void" : "order",
      prefix: code,
      workstation_name: station,
      ot_number: t.ot_number,
      bill_number: session.bill_number ?? null,
      bill_number_pad: opts.billPad,
      bill_number_label: opts.billLabel,
      ticket_id: t.id,
      session_id: t.session_id,
      printed_at: t.printed_at,
    }),
    station,
    printed_at: t.printed_at,
    business_date: opts.businessDate,
    location: otLocation(
      t.location_label ?? null,
      {
        type: session.type,
        room_id: session.room_id,
        table: one(session.restaurant_tables)?.number ?? null,
        room: one(session.rooms)?.number ?? null,
      },
      opts.tableLabels
    ),
    session_type: session.type ?? "",
    customer_name: session.customer_name ?? null,
    customer_phone: session.customer_phone ?? null,
    printed_by: one(t.restaurant_users)?.display_name ?? null,
    waiter: joinWaiters(items.map((i) => waiterByOrderId[i.order_id])),
    waiterByOrderId,
    orderNotes: joinOrderNotes(items.map((i) => notesByOrderId[i.order_id])),
    notesByOrderId,
    items,
    voidLines,
  };
}

/** "KOT-00042", "kot 42" or "42" → 42. Null when there is no usable number in it. */
export function parseOtSearch(q: string | null | undefined): number | null {
  const digits = (q ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const n = Number(digits);
  return n <= 2_147_483_647 ? n : null; // ot_number is a Postgres integer
}

/** A quoted CSV cell. Guest-typed text starting with = + - @ must not run as a formula. */
export function otCsvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
