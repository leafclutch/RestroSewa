"use server";

// Superadmin usage analytics — read-only, cross-tenant, service role behind
// requireSuperAdmin(). The SQL does the aggregating (see
// 20261210000000_superadmin_activity.sql); this file only shapes the result.

import { createServiceClient } from "@/lib/supabase/service";
import { requireSuperAdmin } from "@/lib/auth/guards";
import {
  daysSince,
  emptyTotals,
  fillDays,
  normalizeActivityRow,
  sumActivity,
  usagePeriodRange,
  type ActivityTotals,
  type UsagePeriod,
} from "@/lib/usage-analytics";
import { normalizeCurrency } from "@/lib/currency";

export type UsageRankingRow = {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  type: string;
  is_active: boolean;
  /** Display currency — sales are only ever shown per restaurant, never summed across. */
  currency: string;
  totals: ActivityTotals;
  last_activity: string | null;
  /** Whole Kathmandu days since last activity; null = never used. */
  idle_days: number | null;
};

function fail(where: string, error: { code?: string; message?: string }): never {
  // Throw rather than return zeros: an empty ranking must mean "no activity",
  // never "the query broke" (same rule as getAllRestaurants).
  throw new Error(`${where}: query failed — ${error.code ?? "?"} ${error.message ?? error}`);
}

/** Every restaurant with its activity totals for the period, plus last activity. */
export async function getUsageRanking(period: UsagePeriod): Promise<{
  rows: UsageRankingRow[];
  from: string;
  to: string;
  /** All restaurants together, day by day — never shorter than 7 days (one day is no trend). */
  trend: (ActivityTotals & { day: string })[];
}> {
  await requireSuperAdmin();
  const { from, to } = usagePeriodRange(period);
  const trendRange = usagePeriodRange(period === "today" ? "7d" : period);
  const service = createServiceClient();

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const [restaurants, totals, last, daily] = await Promise.all([
    (service as any).from("restaurants").select("id, name, slug, logo_url, type, is_active, settings"),
    (service as any).rpc("superadmin_activity_totals", { p_from: from, p_to: to }),
    (service as any).rpc("superadmin_last_activity"),
    (service as any).rpc("superadmin_activity_daily", { p_from: trendRange.from, p_to: trendRange.to }),
  ]);
  /* eslint-enable @typescript-eslint/no-explicit-any */
  if (restaurants.error) fail("getUsageRanking() restaurants", restaurants.error);
  if (daily.error) fail("getUsageRanking() daily", daily.error);
  if (totals.error) fail("getUsageRanking() totals", totals.error);
  if (last.error) fail("getUsageRanking() last activity", last.error);

  const totalsById = new Map<string, ActivityTotals>();
  for (const raw of (totals.data ?? []) as Record<string, unknown>[]) {
    const r = normalizeActivityRow({ ...raw, day: to });
    totalsById.set(r.restaurant_id, sumActivity([r]));
  }
  const lastById = new Map<string, string | null>();
  for (const l of (last.data ?? []) as { restaurant_id: string; last_activity: string | null }[]) {
    lastById.set(l.restaurant_id, l.last_activity);
  }

  type RestaurantBase = Omit<UsageRankingRow, "currency" | "totals" | "last_activity" | "idle_days"> & {
    settings: { currency?: unknown } | null;
  };
  const rows: UsageRankingRow[] = ((restaurants.data ?? []) as RestaurantBase[]).map(({ settings, ...r }) => {
    const lastActivity = lastById.get(r.id) ?? null;
    return {
      ...r,
      currency: normalizeCurrency(settings?.currency),
      totals: totalsById.get(r.id) ?? emptyTotals(),
      last_activity: lastActivity,
      idle_days: daysSince(lastActivity),
    };
  });

  // The daily rows carry no restaurant id; a placeholder lets the shared helpers sum them.
  const trend = fillDays(
    ((daily.data ?? []) as Record<string, unknown>[]).map((d) => normalizeActivityRow({ ...d, restaurant_id: "all" })),
    trendRange.days
  );

  return { rows, from, to, trend };
}

export type RestaurantUsage = {
  period: UsagePeriod;
  from: string;
  to: string;
  totals: ActivityTotals;
  /** Day by day, zero-filled — never shorter than 7 days (one day is no trend). */
  daily: (ActivityTotals & { day: string })[];
  last_activity: string | null;
  idle_days: number | null;
};

/** One restaurant: period totals and a zero-filled day-by-day series (at least 7 days). */
export async function getRestaurantUsage(
  restaurantId: string,
  period: UsagePeriod
): Promise<RestaurantUsage> {
  await requireSuperAdmin();
  const { from, to } = usagePeriodRange(period);
  // One query covers both: the trend window always contains the period (both end today).
  const trendRange = usagePeriodRange(period === "today" ? "7d" : period);
  const service = createServiceClient();

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const [activity, last] = await Promise.all([
    (service as any).rpc("superadmin_activity", { p_from: trendRange.from, p_to: to, p_restaurant: restaurantId }),
    (service as any).rpc("superadmin_last_activity"),
  ]);
  /* eslint-enable @typescript-eslint/no-explicit-any */
  if (activity.error) fail("getRestaurantUsage() activity", activity.error);
  if (last.error) fail("getRestaurantUsage() last activity", last.error);

  const rows = ((activity.data ?? []) as Record<string, unknown>[]).map(normalizeActivityRow);
  const lastActivity =
    ((last.data ?? []) as { restaurant_id: string; last_activity: string | null }[]).find(
      (l) => l.restaurant_id === restaurantId
    )?.last_activity ?? null;

  return {
    period,
    from,
    to,
    totals: sumActivity(rows.filter((r) => r.day >= from)),
    daily: fillDays(rows, trendRange.days),
    last_activity: lastActivity,
    idle_days: daysSince(lastActivity),
  };
}
