"use server";

import { createServiceClient } from "@/lib/supabase/service";
import { revalidatePath } from "next/cache";
import { getRestaurantUser } from "@/lib/auth/get-restaurant-user";
import { hasPermission, PERMISSIONS, NAV_ACCESS } from "@/lib/permissions";
import { getRestaurantConfig, revalidateRestaurantInfo } from "@/lib/restaurant-info";
import { notifyMembershipRequest } from "@/lib/push/send";
import { afterResponse } from "@/lib/push/after";
import {
  applicationOutcome,
  normalizePhone,
  parseDateOfBirth,
  validateApplication,
  type MembershipStatus,
} from "@/lib/membership";

// Customer membership — see 20261209000000_memberships.sql. The table has RLS on and
// no policies; everything runs as the service role, scoped by restaurant here. Realtime
// is announced by a DB trigger, so nothing is emitted from these actions.

export type MembershipRow = {
  id: string;
  restaurant_id: string;
  phone: string;
  name: string;
  email: string;
  address: string | null;
  notes: string | null;
  date_of_birth: string | null;
  status: MembershipStatus;
  applied_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
  visits: number;
  total_saved: number;
};

const DISABLED = "Membership is not enabled for this restaurant.";
const DUPLICATE = "That phone number is already registered as a member.";
const DENIED = "Permission denied.";

function revalidateMembership() {
  revalidatePath("/admin/membership");
  revalidatePath("/employee/dashboard");
}

function str(formData: FormData, key: string): string {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function optional(formData: FormData, key: string): string | null {
  return str(formData, key) || null;
}

/** Till lookup by phone. Returns the member regardless of status — the caller decides. */
export async function lookupMembership(
  phone: string,
): Promise<
  | { id: string; name: string; status: MembershipStatus; percent: number }
  | { notFound: true }
  | { error: string }
> {
  const ru = await getRestaurantUser();
  if (!hasPermission(ru, PERMISSIONS.CLOSE_BILLS)) return { error: DENIED };
  const config = await getRestaurantConfig(ru.restaurant_id);
  if (!config.membershipEnabled) return { error: DISABLED };

  const normalized = normalizePhone(phone);
  if (!normalized) return { error: "Phone number is required." };

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (service as any)
    .from("memberships")
    .select("id, name, status")
    .eq("restaurant_id", ru.restaurant_id)
    .eq("phone", normalized)
    .maybeSingle();
  if (error) return { error: "Could not look up the member." };
  if (!data) return { notFound: true };
  return {
    id: data.id,
    name: data.name,
    status: data.status as MembershipStatus,
    percent: config.membershipPercent,
  };
}

export async function applyForMembership(
  formData: FormData,
): Promise<{ error: string } | { status: MembershipStatus; id: string }> {
  const ru = await getRestaurantUser();
  const canManage = hasPermission(ru, PERMISSIONS.MANAGE_MEMBERSHIP);
  if (!hasPermission(ru, PERMISSIONS.CLOSE_BILLS) && !canManage) return { error: DENIED };
  const config = await getRestaurantConfig(ru.restaurant_id);
  if (!config.membershipEnabled) return { error: DISABLED };

  const name = str(formData, "name");
  const rawPhone = str(formData, "phone");
  const email = str(formData, "email");
  const invalid = validateApplication({ name, phone: rawPhone, email });
  if (invalid) return { error: invalid };

  const phone = normalizePhone(rawPhone);
  const address = optional(formData, "address");
  const notes = optional(formData, "notes");
  const dob = parseDateOfBirth(str(formData, "date_of_birth"));
  if (dob === undefined) return { error: "Enter a valid date of birth." };
  const byManager = canManage && formData.get("direct") === "true";

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing, error: findErr } = await (service as any)
    .from("memberships")
    .select("id, status")
    .eq("restaurant_id", ru.restaurant_id)
    .eq("phone", phone)
    .maybeSingle();
  if (findErr) return { error: "Could not check existing members." };

  const outcome = applicationOutcome(
    (existing?.status as MembershipStatus | undefined) ?? null,
    config.membershipAutoAccept,
    byManager,
  );
  if (outcome.action === "none") {
    return { error: `This number is already a member (status: ${outcome.status}).` };
  }
  const status = outcome.status as MembershipStatus;
  const decided =
    status === "active" ? { decided_by: ru.id, decided_at: new Date().toISOString() } : { decided_by: null, decided_at: null };

  if (outcome.action === "reopen") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (service as any)
      .from("memberships")
      .update({
        name,
        email,
        address,
        notes,
        date_of_birth: dob,
        status,
        applied_by: ru.id,
        ...decided,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .eq("restaurant_id", ru.restaurant_id);
    if (error) return { error: "Could not save the application." };
    revalidateMembership();
    if (status === "pending") afterResponse(() => notifyMembershipRequest(ru.restaurant_id, { name }));
    return { status, id: existing.id as string };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: created, error } = await (service as any)
    .from("memberships")
    .insert({
      restaurant_id: ru.restaurant_id,
      phone,
      name,
      email,
      address,
      notes,
      date_of_birth: dob,
      status,
      applied_by: ru.id,
      ...decided,
    })
    .select("id")
    .single();
  if (error) {
    return { error: error.code === "23505" ? DUPLICATE : "Could not save the application." };
  }
  revalidateMembership();
  // Only a request someone must act on (Manual accept) earns a push; Auto-accepted
  // members need nothing from anyone.
  if (status === "pending") afterResponse(() => notifyMembershipRequest(ru.restaurant_id, { name }));
  return { status, id: created.id as string };
}

export async function listMemberships(): Promise<MembershipRow[]> {
  const ru = await getRestaurantUser();
  if (!NAV_ACCESS.canSeeMembership(ru)) return [];
  const config = await getRestaurantConfig(ru.restaurant_id);
  if (!config.membershipEnabled) return [];

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: members, error: membersErr } = await (service as any)
    .from("memberships")
    .select("*")
    .eq("restaurant_id", ru.restaurant_id)
    .order("created_at", { ascending: false });
  if (membersErr) {
    throw new Error(`listMemberships(): members query failed — ${membersErr.code ?? "?"} ${membersErr.message ?? membersErr}`);
  }
  const rows = (members ?? []) as Omit<MembershipRow, "visits" | "total_saved">[];
  if (rows.length === 0) return [];

  // Aggregated in SQL: a row fetch would be capped at 1000 rows by PostgREST.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: stats, error: statsErr } = await (service as any).rpc("membership_stats", {
    p_restaurant_id: ru.restaurant_id,
  });
  if (statsErr) {
    throw new Error(`listMemberships(): stats query failed — ${statsErr.code ?? "?"} ${statsErr.message ?? statsErr}`);
  }
  const agg = new Map<string, { visits: number; saved: number }>();
  for (const s of (stats ?? []) as { membership_id: string; visits: number | string; total_saved: number | string }[]) {
    agg.set(s.membership_id, { visits: Number(s.visits), saved: Number(s.total_saved) });
  }

  return rows.map((r) => ({
    ...r,
    visits: agg.get(r.id)?.visits ?? 0,
    total_saved: agg.get(r.id)?.saved ?? 0,
  }));
}

const TRANSITIONS: Record<MembershipStatus, MembershipStatus[]> = {
  pending: ["active", "rejected"],
  active: ["suspended"],
  suspended: ["active"],
  rejected: ["active"],
};

export async function setMembershipStatus(
  id: string,
  to: "active" | "rejected" | "suspended",
): Promise<{ error: string } | null> {
  const ru = await getRestaurantUser();
  if (!NAV_ACCESS.canManageMembership(ru)) return { error: DENIED };
  const config = await getRestaurantConfig(ru.restaurant_id);
  if (!config.membershipEnabled) return { error: DISABLED };

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: row } = await (service as any)
    .from("memberships")
    .select("status")
    .eq("id", id)
    .eq("restaurant_id", ru.restaurant_id)
    .maybeSingle();
  if (!row) return { error: "Member not found." };

  const from = row.status as MembershipStatus;
  if (!TRANSITIONS[from]?.includes(to)) {
    return { error: `A ${from} member can't be changed to ${to}.` };
  }

  const now = new Date().toISOString();
  // The status in the filter makes a concurrent change lose cleanly instead of overwriting.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: updated, error } = await (service as any)
    .from("memberships")
    .update({ status: to, decided_by: ru.id, decided_at: now, updated_at: now })
    .eq("id", id)
    .eq("restaurant_id", ru.restaurant_id)
    .eq("status", from)
    .select("id");
  if (error) return { error: "Could not update the member." };
  if (!updated || updated.length === 0) return { error: "This member was just changed. Refresh and try again." };

  revalidateMembership();
  return null;
}

export async function updateMembership(formData: FormData): Promise<{ error: string } | null> {
  const ru = await getRestaurantUser();
  if (!NAV_ACCESS.canManageMembership(ru)) return { error: DENIED };
  const config = await getRestaurantConfig(ru.restaurant_id);
  if (!config.membershipEnabled) return { error: DISABLED };

  const id = str(formData, "id");
  if (!id) return { error: "Member not found." };

  const name = str(formData, "name");
  const rawPhone = str(formData, "phone");
  const email = str(formData, "email");
  const invalid = validateApplication({ name, phone: rawPhone, email });
  if (invalid) return { error: invalid };
  const dob = parseDateOfBirth(str(formData, "date_of_birth"));
  if (dob === undefined) return { error: "Enter a valid date of birth." };

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: updated, error } = await (service as any)
    .from("memberships")
    .update({
      name,
      phone: normalizePhone(rawPhone),
      email,
      address: optional(formData, "address"),
      notes: optional(formData, "notes"),
      date_of_birth: dob,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("restaurant_id", ru.restaurant_id)
    .select("id");
  if (error) {
    return { error: error.code === "23505" ? DUPLICATE : "Could not update the member." };
  }
  if (!updated || updated.length === 0) return { error: "Member not found." };

  revalidateMembership();
  return null;
}

export async function updateMembershipSettings(formData: FormData): Promise<{ error: string } | null> {
  const ru = await getRestaurantUser();
  if (ru.role !== "restaurant_admin") return { error: DENIED };
  const config = await getRestaurantConfig(ru.restaurant_id);
  if (!config.membershipEnabled) return { error: DISABLED };

  const raw = str(formData, "percent");
  const percent = Number(raw);
  if (!raw || !Number.isFinite(percent) || percent <= 0 || percent > 100) {
    return { error: "Discount must be more than 0 and at most 100 percent." };
  }
  const autoAccept = formData.get("auto_accept") === "true" || formData.get("auto_accept") === "on";

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any)
    .from("restaurants")
    .update({ membership_discount_percent: percent, membership_auto_accept: autoAccept })
    .eq("id", ru.restaurant_id);
  if (error) return { error: "Could not save the settings." };

  revalidateRestaurantInfo(ru.restaurant_id);
  revalidateMembership();
  return null;
}
