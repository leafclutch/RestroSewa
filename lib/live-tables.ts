import { joinWaiters, orderTakenBy } from "./printing/ticket-payload.ts";

// What Admin → Tables → Live status shows for each table, from the raw database rows.

export type LiveRequest = "bill" | "waiter" | "approval";

export type TableLive = {
  id: string;
  number: string;
  group_id: string | null;
  /** "off" is a table switched off in Setup. An open bill always wins, so it is never hidden. */
  state: "active" | "available" | "cleaning" | "off";
  /** When the party sat down, or when the table was left dirty. */
  since: string | null;
  /** Units still on the bill, and how many of those have not gone out yet. */
  items: number;
  pending: number;
  total: number;
  waiter: string | null;
  requests: LiveRequest[];
};

type RawItem = { item_price: number | string; active_quantity: number; served_quantity: number | null };
type RawOrder = Parameters<typeof orderTakenBy>[0] & { session_order_items?: RawItem[] | null };
export type RawSession = {
  id: string;
  table_id: string | null;
  status: string;
  opened_at: string;
  session_orders?: RawOrder[] | null;
};
export type RawTable = {
  id: string;
  number: string;
  group_id: string | null;
  is_active: boolean;
  cleaning_since: string | null;
};
export type RawRequest = {
  type: string;
  session_id: string | null;
  table_id?: string | null;
  room_id?: string | null;
};

/** T2 before T10. */
export const byNumber = (a: { number: string }, b: { number: string }) =>
  a.number.localeCompare(b.number, "en", { numeric: true });

/**
 * A guest's open requests at one place. One raised in an earlier session is stale, so a
 * request that names a session only counts for that session.
 */
export function requestsFor(rows: RawRequest[], placeId: string, sessionId: string | null): LiveRequest[] {
  const mine = rows.filter((r) =>
    r.session_id ? r.session_id === sessionId : (r.table_id ?? r.room_id) === placeId
  );
  const out: LiveRequest[] = [];
  if (mine.some((r) => r.type === "request_bill")) out.push("bill");
  if (mine.some((r) => r.type === "call_waiter")) out.push("waiter");
  return out;
}

export function toLiveTables(tables: RawTable[], sessions: RawSession[], requests: RawRequest[]): TableLive[] {
  return [...tables].sort(byNumber).map((t) => {
    const mine = sessions.filter((s) => s.table_id === t.id);
    const session = mine.find((s) => s.status === "active") ?? null;
    const orders = session?.session_orders ?? [];
    const lines = orders.flatMap((o) => o.session_order_items ?? []);
    const live = requestsFor(requests, t.id, session?.id ?? null);
    // A first QR order that staff have not accepted yet: the table still counts as free.
    if (!session && mine.some((s) => s.status === "pending_activation")) live.push("approval");

    return {
      id: t.id,
      number: t.number,
      group_id: t.group_id,
      state: session ? "active" : !t.is_active ? "off" : t.cleaning_since ? "cleaning" : "available",
      since: session ? session.opened_at : t.is_active ? t.cleaning_since : null,
      items: lines.reduce((n, i) => n + Number(i.active_quantity), 0),
      pending: lines.reduce((n, i) => n + Math.max(0, Number(i.active_quantity) - Number(i.served_quantity ?? 0)), 0),
      total: lines.reduce((n, i) => n + Number(i.item_price) * Number(i.active_quantity), 0),
      waiter: joinWaiters(orders.map(orderTakenBy)),
      requests: live,
    };
  });
}
