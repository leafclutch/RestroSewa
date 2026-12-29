import "server-only";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { formatSessionLocationLabel, joinOrderNotes, QR_ORDER_LABEL } from "@/lib/printing/ticket-payload";

type EnqueueOrderParams = {
  restaurantId: string;
  sessionId: string;
  orderId: string;
  source: "staff" | "customer";
  triggeredBy?: string | null;
  staffName?: string | null;
};

/**
 * Automatically issue order_ticket(s) and enqueue durable print_jobs for a newly
 * placed order, when automatic printing is enabled for the restaurant.
 *
 * Guarantees:
 * - Never throws into the order-placement flow (order persistence always wins).
 * - Never auto-prints while a session is `pending_activation`.
 * - Never stamps `ticket_id` for workstations with no active paired printer route
 *   (the SQL RPC checks routing before calling `generate_order_ticket`).
 * - Preserves bill-only unassigned custom items (`!workstation_id && is_custom`).
 */
export async function enqueueAutoPrintForOrder(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: any,
  params: EnqueueOrderParams
): Promise<void> {
  try {
    const cfg = await getRestaurantConfig(params.restaurantId);
    if (!cfg.autoPrintEnabled) return;
    if (params.source === "customer" && !cfg.autoPrintCustomerOrders) return;

    const [sessionRes, itemsRes, orderRes] = await Promise.all([
      service
        .from("sessions")
        .select(
          "id, type, status, bill_number, customer_name, customer_phone, restaurant_tables ( number ), rooms ( number )"
        )
        .eq("id", params.sessionId)
        .eq("restaurant_id", params.restaurantId)
        .maybeSingle(),
      service
        .from("session_order_items")
        .select("id, workstation_id, workstation_name, is_custom, active_quantity, quantity")
        .eq("order_id", params.orderId)
        .is("ticket_id", null)
        .is("cancelled_at", null)
        .order("created_at"),
      service.from("session_orders").select("notes").eq("id", params.orderId).maybeSingle(),
    ]);

    const session = sessionRes.data;
    if (!session || session.status !== "active") return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawItems = (itemsRes.data as any[]) ?? [];
    if (rawItems.length === 0) return;

    // Group items by workstation_id (`null` for unassigned menu items).
    const buckets = new Map<string, { workstationId: string | null; workstationName: string; itemIds: string[] }>();
    for (const it of rawItems) {
      const qty = Number(it.active_quantity ?? it.quantity ?? 0);
      if (qty <= 0) continue;
      // Bill-only unassigned custom items never print on KOT/BOT.
      if (!it.workstation_id && it.is_custom) continue;

      const key = it.workstation_id ?? "__none";
      const existing = buckets.get(key);
      if (existing) {
        existing.itemIds.push(it.id as string);
      } else {
        buckets.set(key, {
          workstationId: (it.workstation_id as string | null) ?? null,
          workstationName: (it.workstation_name as string | null) || "General",
          itemIds: [it.id as string],
        });
      }
    }

    if (buckets.size === 0) return;

    const locationLabel = formatSessionLocationLabel({
      tableNumber: session.restaurant_tables?.number,
      roomNumber: session.rooms?.number,
      sessionType: session.type,
    });

    const basePayload = {
      restaurant_name: cfg.name,
      session_id: params.sessionId,
      location_label: locationLabel,
      customer_name: session.customer_name ?? null,
      customer_phone: session.customer_phone ?? null,
      staff_name: params.staffName ?? (params.source === "customer" ? QR_ORDER_LABEL : null),
      waiter_name: params.source === "customer" ? QR_ORDER_LABEL : params.staffName ?? null,
      order_notes: joinOrderNotes([orderRes.data?.notes]),
      bill_number: session.bill_number ?? null,
      bill_number_pad: cfg.bill_number_pad,
      bill_number_label: cfg.bill_number_label,
    };

    // Call sequentially per workstation so lock acquisition on `sessions` stays ordered.
    for (const bucket of buckets.values()) {
      const { error } = await service.rpc("enqueue_order_print_jobs", {
        p_restaurant_id: params.restaurantId,
        p_session_id: params.sessionId,
        p_workstation_id: bucket.workstationId,
        p_item_ids: bucket.itemIds,
        p_triggered_by: params.triggeredBy ?? null,
        p_payload_base: {
          ...basePayload,
          workstation_name: bucket.workstationName,
        },
        p_ttl_minutes: cfg.printJobTtlMinutes,
      });
      if (error) {
        console.error("[auto-print] enqueue_order_print_jobs failed:", error.message);
      }
    }
  } catch (err) {
    console.error("[auto-print] unexpected error queueing order print:", err);
  }
}

type EnqueueVoidParams = {
  restaurantId: string;
  sessionId: string;
  orderId?: string | null;
  itemId?: string | null;
  triggeredBy?: string | null;
  staffName?: string | null;
};

/**
 * Automatically issue void ticket(s) and enqueue print_jobs for newly cancelled units
 * of items that were ALREADY ticketed (`soi.ticket_id IS NOT NULL`).
 */
export async function enqueueAutoVoidForCancellations(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: any,
  params: EnqueueVoidParams
): Promise<void> {
  try {
    const cfg = await getRestaurantConfig(params.restaurantId);
    if (!cfg.autoPrintEnabled || !cfg.autoPrintVoidTickets) return;

    // Find pending cancellation events for this item or order where the item had already been ticketed.
    let cancelQuery = service
      .from("session_order_item_cancellations")
      .select(
        "id, order_item_id, session_order_items!inner ( id, order_id, workstation_id, workstation_name, ticket_id )"
      )
      .eq("restaurant_id", params.restaurantId)
      .is("void_ticket_id", null)
      .not("session_order_items.ticket_id", "is", null)
      .order("cancelled_at");

    if (params.itemId) {
      cancelQuery = cancelQuery.eq("order_item_id", params.itemId);
    } else if (params.orderId) {
      cancelQuery = cancelQuery.eq("session_order_items.order_id", params.orderId);
    }

    const [sessionRes, cancelsRes] = await Promise.all([
      service
        .from("sessions")
        .select(
          "id, type, bill_number, customer_name, customer_phone, restaurant_tables ( number ), rooms ( number )"
        )
        .eq("id", params.sessionId)
        .eq("restaurant_id", params.restaurantId)
        .maybeSingle(),
      cancelQuery,
    ]);

    const session = sessionRes.data;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = (cancelsRes.data as any[]) ?? [];
    if (!session || rows.length === 0) return;

    const buckets = new Map<string, { workstationId: string | null; workstationName: string; ids: string[] }>();
    for (const ev of rows) {
      const soi = Array.isArray(ev.session_order_items)
        ? ev.session_order_items[0]
        : ev.session_order_items;
      if (!soi?.ticket_id) continue;
      const key = soi.workstation_id ?? "__none";
      const existing = buckets.get(key);
      if (existing) {
        existing.ids.push(ev.id as string);
      } else {
        buckets.set(key, {
          workstationId: (soi.workstation_id as string | null) ?? null,
          workstationName: (soi.workstation_name as string | null) || "General",
          ids: [ev.id as string],
        });
      }
    }

    if (buckets.size === 0) return;

    const locationLabel = formatSessionLocationLabel({
      tableNumber: session.restaurant_tables?.number,
      roomNumber: session.rooms?.number,
      sessionType: session.type,
    });

    const basePayload = {
      restaurant_name: cfg.name,
      session_id: params.sessionId,
      location_label: locationLabel,
      customer_name: session.customer_name ?? null,
      customer_phone: session.customer_phone ?? null,
      staff_name: params.staffName ?? null,
      bill_number: session.bill_number ?? null,
      bill_number_pad: cfg.bill_number_pad,
      bill_number_label: cfg.bill_number_label,
    };

    for (const bucket of buckets.values()) {
      const { error } = await service.rpc("enqueue_void_print_jobs", {
        p_restaurant_id: params.restaurantId,
        p_session_id: params.sessionId,
        p_workstation_id: bucket.workstationId,
        p_cancellation_ids: bucket.ids,
        p_triggered_by: params.triggeredBy ?? null,
        p_payload_base: {
          ...basePayload,
          workstation_name: bucket.workstationName,
        },
        p_ttl_minutes: cfg.printJobTtlMinutes,
      });
      if (error) {
        console.error("[auto-print] enqueue_void_print_jobs failed:", error.message);
      }
    }
  } catch (err) {
    console.error("[auto-print] unexpected error queueing void print:", err);
  }
}
