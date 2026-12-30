"use server";

import { getRestaurantUser } from "@/lib/auth/get-restaurant-user";
import { createServiceClient } from "@/lib/supabase/service";
import { ITEM_SALES_ACCESS } from "@/lib/permissions";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { businessDate, businessPeriodBounds, businessToday } from "@/lib/business-day";
import { formatDateTime } from "@/lib/format-time";
import { tableLabelsBySession } from "@/lib/printing/issued-ticket";
import { otCsvCell, parseOtSearch, toOtRow, type OtRow } from "@/lib/reports/ot-report";

export type OtPeriod = "today" | "week" | "month" | "year" | "all" | "custom";

export type OtFilters = {
  period?: OtPeriod;
  from?: string | null;
  to?: string | null;
  workstationId?: string | null;
  kind?: "order" | "void" | null;
  /** An OT number, with or without its code. */
  search?: string | null;
};

export type OtReport = {
  period: OtPeriod;
  /** Tickets per period, before the station/type/number filters. */
  overview: { today: number; week: number; month: number; year: number; all: number };
  /** Tickets matching every filter; `rows` holds the newest of them. */
  total: number;
  cancellations: number;
  rows: OtRow[];
  stations: { id: string; name: string }[];
  restaurant: { name: string; paper_width_mm: 58 | 80 };
  businessToday: string;
  businessYesterday: string;
};

const PAGE = 50;
const MAX_ROWS = 500;
const CSV_BATCH = 500;

const TICKET_SELECT = `id, kind, ot_number, prefix, printed_at, location_label, session_id,
  workstation_id, workstation_name, workstations ( name, ticket_code ),
  restaurant_users ( display_name ),
  sessions ( type, room_id, bill_number, customer_name, customer_phone,
    restaurant_tables ( number ), rooms ( number ) ),
  session_order_items ( id, item_name, item_price, quantity, cancelled_quantity, notes,
    is_custom, order_id, created_at, session_orders ( via_qr, notes, restaurant_users ( display_name ) ),
    session_order_item_cancellations ( qty, cancelled_at ) ),
  session_order_item_cancellations ( id, qty, cancelled_at,
    session_order_items ( id, item_name, is_custom ) )`;

type Viewer = Awaited<ReturnType<typeof getRestaurantUser>>;

/** OTs are a tab of Item Sales, so whoever may open that report may open this one. */
async function requireViewer(): Promise<Viewer> {
  const ru = await getRestaurantUser();
  if (!ITEM_SALES_ACCESS.canView(ru)) throw new Error("You don't have permission to view OTs.");
  return ru;
}

/** A query over this restaurant's tickets with every filter applied. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ticketQuery(service: any, ru: Viewer, f: OtFilters, select: string, options?: object) {
  let q = service.from("order_tickets").select(select, options).eq("restaurant_id", ru.restaurant_id);
  const period = f.period ?? "today";
  if (period !== "all") {
    const b = businessPeriodBounds(period, ru.dayRule, f.from, f.to);
    q = q.gte("printed_at", b.from.toISOString()).lt("printed_at", b.to.toISOString());
  }
  if (f.workstationId) q = q.eq("workstation_id", f.workstationId);
  if (f.kind) q = q.eq("kind", f.kind);
  if (f.search?.trim()) q = q.eq("ot_number", parseOtSearch(f.search) ?? -1);
  return q;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toRows(service: any, ru: Viewer, tickets: any[]): Promise<OtRow[]> {
  const [cfg, labels] = await Promise.all([
    getRestaurantConfig(ru.restaurant_id),
    tableLabelsBySession(service, [
      ...new Set(tickets.filter((t) => t.location_label && t.sessions?.room_id).map((t) => t.session_id as string)),
    ]),
  ]);
  return tickets.map((t) =>
    toOtRow(t, {
      billPad: cfg.bill_number_pad,
      billLabel: cfg.bill_number_label,
      businessDate: businessDate(new Date(t.printed_at), ru.dayRule),
      tableLabels: labels.get(t.session_id),
    })
  );
}

// Self-authing, like getSalesReport, so the client can re-query on every filter change.
export async function getOtReport(filters: OtFilters & { limit?: number } = {}): Promise<OtReport> {
  const ru = await requireViewer();
  const service = createServiceClient();
  const limit = Math.min(MAX_ROWS, Math.max(PAGE, Math.floor(filters.limit ?? PAGE)));
  const head = { count: "exact", head: true };
  const countFor = (period: OtPeriod) => ticketQuery(service, ru, { period }, "id", head);

  const [cfg, list, voids, stations, today, week, month, year, all] = await Promise.all([
    getRestaurantConfig(ru.restaurant_id),
    ticketQuery(service, ru, filters, TICKET_SELECT, { count: "exact" })
      .order("printed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit),
    ticketQuery(service, ru, filters, "id", head).eq("kind", "void"),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any).from("workstations").select("id, name").eq("restaurant_id", ru.restaurant_id).order("name"),
    countFor("today"),
    countFor("week"),
    countFor("month"),
    countFor("year"),
    countFor("all"),
  ]);
  if (list.error) throw new Error(`Could not load OTs: ${list.error.message}`);

  return {
    period: filters.period ?? "today",
    overview: {
      today: today.count ?? 0,
      week: week.count ?? 0,
      month: month.count ?? 0,
      year: year.count ?? 0,
      all: all.count ?? 0,
    },
    total: list.count ?? 0,
    cancellations: voids.count ?? 0,
    rows: await toRows(service, ru, list.data ?? []),
    stations: stations.data ?? [],
    restaurant: { name: cfg.name, paper_width_mm: cfg.paper_width_mm },
    businessToday: businessToday(ru.dayRule),
    businessYesterday: businessDate(businessPeriodBounds("yesterday", ru.dayRule).from, ru.dayRule),
  };
}

/** Every ticket under the current filters, not only those on screen. */
export async function exportOtCsv(
  filters: OtFilters = {}
): Promise<{ filename: string; csv: string } | { error: string }> {
  const ru = await requireViewer();
  const service = createServiceClient();

  const header = [
    "Date & Time", "OT Number", "Type", "Station", "Table/Room", "Customer", "Waiter", "Printed By",
    "Items", "Total Qty", "Cancelled Qty", "Order Note",
  ];
  const lines = [header.map(otCsvCell).join(",")];

  // Oldest first, so tickets printed during the export only ever land after the last page.
  for (let from = 0; ; from += CSV_BATCH) {
    const { data, error } = await ticketQuery(service, ru, filters, TICKET_SELECT)
      .order("printed_at")
      .order("id")
      .range(from, from + CSV_BATCH - 1);
    if (error) return { error: "Could not export OTs. Please try again." };
    for (const r of await toRows(service, ru, data ?? [])) {
      const isVoid = r.kind === "void";
      lines.push(
        [
          formatDateTime(r.printed_at),
          r.number.value,
          isVoid ? "Cancellation" : "Order",
          r.station,
          r.location,
          [r.customer_name, r.customer_phone].filter(Boolean).join(" "),
          r.waiter ?? "",
          r.printed_by ?? "",
          isVoid
            ? r.voidLines.map((l) => `${l.qty} x ${l.item_name}`).join("; ")
            : r.items.map((i) => `${i.quantity} x ${i.item_name}${i.notes ? ` (${i.notes})` : ""}`).join("; "),
          isVoid ? 0 : r.items.reduce((s, i) => s + i.quantity, 0),
          isVoid
            ? r.voidLines.reduce((s, l) => s + l.qty, 0)
            : r.items.reduce((s, i) => s + i.cancelled, 0),
          r.orderNotes.join("; "),
        ]
          .map(otCsvCell)
          .join(",")
      );
    }
    if ((data ?? []).length < CSV_BATCH) break;
  }

  return {
    filename: `ots_${filters.period ?? "today"}_${businessToday(ru.dayRule)}.csv`,
    csv: "\uFEFF" + lines.join("\r\n"), // BOM so Excel reads UTF-8
  };
}
