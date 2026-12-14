"use server";

import { createServiceClient } from "@/lib/supabase/service";
import { revalidatePath } from "next/cache";
import { requireRestaurantAdmin } from "@/lib/auth/guards";

// Guest "Report a problem" inbox — see 20261214000000_guest_reports.sql. RLS on, no
// policies: everything runs as the service role, scoped to the admin's restaurant here.
// Guests file reports through submitGuestReport (app/actions/customer.ts). Realtime is
// announced by a DB trigger on the table, so nothing is emitted from these actions.

export type GuestReportStatus = "new" | "resolved";

export type GuestReportRow = {
  id: string;
  location_label: string;
  message: string;
  name: string | null;
  phone: string | null;
  status: GuestReportStatus;
  created_at: string;
  resolved_at: string | null;
  /** Who marked it resolved, when known (the user row may since have gone). */
  resolved_by_name: string | null;
};

/** Reports for the signed-in admin's restaurant, newest first. */
export async function listGuestReports(status: GuestReportStatus): Promise<GuestReportRow[]> {
  const { restaurantUser } = await requireRestaurantAdmin();
  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (service as any)
    .from("guest_reports")
    .select(
      "id, location_label, message, name, phone, status, created_at, resolved_at, resolver:restaurant_users!guest_reports_resolved_by_fkey ( display_name )"
    )
    .eq("restaurant_id", restaurantUser.restaurant_id)
    .eq("status", status)
    .order(status === "new" ? "created_at" : "resolved_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("[guest-reports] list failed:", error.message);
    return [];
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id,
    location_label: r.location_label,
    message: r.message,
    name: r.name,
    phone: r.phone,
    status: r.status,
    created_at: r.created_at,
    resolved_at: r.resolved_at,
    resolved_by_name: r.resolver?.display_name ?? null,
  }));
}

/** Mark a report resolved, or reopen it. Admins only, own restaurant only. */
export async function setGuestReportStatus(
  id: string,
  status: GuestReportStatus
): Promise<{ error?: string }> {
  if (status !== "new" && status !== "resolved") return { error: "Invalid status." };
  const { restaurantUser } = await requireRestaurantAdmin();
  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (service as any)
    .from("guest_reports")
    .update(
      status === "resolved"
        ? { status, resolved_by: restaurantUser.id, resolved_at: new Date().toISOString() }
        : { status, resolved_by: null, resolved_at: null }
    )
    .eq("id", id)
    .eq("restaurant_id", restaurantUser.restaurant_id)
    .select("id");
  if (error) return { error: "Could not update the report. Please try again." };
  if (!data || data.length === 0) return { error: "Report not found." };

  revalidatePath("/admin/reports");
  // The sidebar count lives in the admin layout.
  revalidatePath("/admin", "layout");
  return {};
}
