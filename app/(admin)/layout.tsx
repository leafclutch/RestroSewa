import { requireRestaurantStaff } from "@/lib/auth/guards";
import { createServiceClient } from "@/lib/supabase/service";
import { ITEM_SALES_ACCESS, STOCK_ACCESS } from "@/lib/permissions";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { hasRooms, normalizeBusinessType } from "@/lib/business-type";
import { AdminSidebar } from "./admin/_components/admin-sidebar";
import { OfflineGate } from "@/components/pwa/offline-gate";
import { PushOwnerSync } from "@/components/pwa/push-owner-sync";
import { SubscriptionWatermark } from "@/components/subscription-watermark";
import { subscriptionDaysRemaining } from "@/lib/subscription";
import { CurrencyProvider } from "@/components/currency-provider";
import { normalizeCurrency } from "@/lib/currency";
import { PullToRefresh } from "@/components/pwa/pull-to-refresh";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Layout allows any active staff member — individual pages guard their own permissions.
  const { restaurantUser } = await requireRestaurantStaff();

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: restaurant, error } = await (service as any)
    .from("restaurants")
    .select("name, logo_url, type, install_date, subscription_extra_days, settings")
    .eq("id", restaurantUser.restaurant_id)
    .single();

  // Every downstream default in this layout (name, logo, showRooms, the
  // watermark) silently swallowed a failed query as "restaurant just has no
  // name/logo set" — exactly how a migration lagging behind this layout's own
  // code (querying columns the database doesn't have yet) presented as a
  // missing logo and a missing watermark with nothing in any log to explain
  // it. Throw instead, same as `getAllRestaurants`.
  if (error) {
    throw new Error(
      `AdminLayout: restaurant lookup failed for ${restaurantUser.restaurant_id} — ` +
        `${error.code ?? "?"} ${error.message ?? error}`
    );
  }

  // Computed fresh every request — deliberately NOT the 60s-cached
  // `getRestaurantConfig()` (not called from this layout today), since a
  // countdown that says "today" should always mean today.
  const daysRemaining = subscriptionDaysRemaining(
    restaurant?.install_date ?? null,
    restaurant?.subscription_extra_days ?? 0
  );

  // A restaurant-only client has no hotel side, so the Rooms module is hidden
  // entirely (not just visually) — the link never renders and the page redirects.
  const showRooms = hasRooms(normalizeBusinessType(restaurant?.type));

  // Membership is a rarely-flipped superadmin toggle, so the cached config is fine. The page
  // is admin-only (requireRestaurantAdmin), so the link is too.
  const { membershipEnabled } = await getRestaurantConfig(restaurantUser.restaurant_id);
  const showMembership = membershipEnabled && restaurantUser.role === "restaurant_admin";

  // Pending membership requests → the red count on the sidebar link. Fresh every request
  // (a count, not the rows), and kept live by the "membership" realtime topic below.
  let membershipPending = 0;
  if (showMembership) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { count, error: pendingErr } = await (service as any)
      .from("memberships")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantUser.restaurant_id)
      .eq("status", "pending");
    // A badge is a hint, never worth breaking the admin area over — log and show none.
    if (pendingErr) console.error("[admin layout] pending membership count failed:", pendingErr.message);
    else membershipPending = count ?? 0;
  }

  // New guest reports ("Report a problem" on the QR menu) → the red count on Reports.
  // Admin-only, same shape as the membership count: a hint, never worth breaking over.
  const isAdmin = restaurantUser.role === "restaurant_admin";
  let reportsNew = 0;
  if (isAdmin) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { count, error: reportsErr } = await (service as any)
      .from("guest_reports")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantUser.restaurant_id)
      .eq("status", "new");
    if (reportsErr) console.error("[admin layout] new guest report count failed:", reportsErr.message);
    else reportsNew = count ?? 0;
  }

  return (
    // Read fresh on every request (not the 60s-cached config), so a currency change in
    // Settings shows on the very next navigation.
    <CurrencyProvider code={normalizeCurrency(restaurant?.settings?.currency)}>
    <div className="admin-surface flex min-h-screen" style={{ background: "var(--color-canvas-soft)" }}>
      <AdminSidebar
        restaurantName={restaurant?.name ?? "Restaurant"}
        restaurantLogo={restaurant?.logo_url ?? null}
        // Don't advertise links that would only bounce the user. Each lane is gated
        // on its own right: a storekeeper sees Stock; a purchaser sees Purchases; a
        // vendor manager sees Vendors; Finance needs view_finance. So a buyer with
        // only manage_purchases never sees a Stock or Vendors link that would redirect.
        showStock={STOCK_ACCESS.canViewStock(restaurantUser)}
        showPurchases={STOCK_ACCESS.canViewPurchases(restaurantUser)}
        showVendors={STOCK_ACCESS.canViewVendors(restaurantUser)}
        showItemSales={ITEM_SALES_ACCESS.canView(restaurantUser)}
        showExpenses={STOCK_ACCESS.canViewExpenses(restaurantUser)}
        showFinance={STOCK_ACCESS.canViewFinance(restaurantUser)}
        // Rooms only exist for a hotel / restaurant+hotel client.
        showRooms={showRooms}
        showMembership={showMembership}
        membershipPending={membershipPending}
        showReports={isAdmin}
        reportsNew={reportsNew}
        // Settings (billing) is owner-only; the page redirects non-admins anyway.
        showSettings={restaurantUser.role === "restaurant_admin"}
      />
      {/* Only this column scrolls — the sidebar is sticky and stays put.
          pt-12 offsets the fixed mobile top bar; md:pt-0 on desktop, where the
          sidebar replaces it. `min-w-0` keeps wide tables from stretching the row. */}
      <main className="flex-1 min-w-0 pt-12 md:pt-0">
        {/* Pull down to refetch, as on the staff dashboard. `resync` also reloads
            the sections that fetch for themselves, under their current filters. */}
        <PullToRefresh resync>{children}</PullToRefresh>
      </main>

      {/* A settings change (closing hour, currency, name, logo…) touches every
          admin screen, so it is handled once here rather than on each page. */}
      <RealtimeRefresh topics={["settings"]} />
      {/* A request made at the till updates the sidebar count without a reload. */}
      {showMembership && <RealtimeRefresh topics={["membership"]} />}
      {/* A guest's report updates the Reports count without a reload. */}
      {isAdmin && <RealtimeRefresh topics={["reports"]} />}

      {/* The admin surface writes too — menu prices, stock, payroll — so it gets the
          same refusal-to-write-offline as the floor. */}
      <OfflineGate />
      {/* This device's alerts belong to whoever is signed in now. */}
      <PushOwnerSync />
      <SubscriptionWatermark daysRemaining={daysRemaining} />
    </div>
    </CurrencyProvider>
  );
}
