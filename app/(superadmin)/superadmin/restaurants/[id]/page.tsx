import Link from "next/link";
import { notFound } from "next/navigation";
import { getRestaurantWithStaff } from "@/app/actions/restaurants";
import { AddStaffForm } from "./_components/add-staff-form";
import { StaffSection } from "./_components/staff-section";
import { RestaurantDetailClient } from "./_components/restaurant-detail-client";
import { hasRooms, normalizeBusinessType } from "@/lib/business-type";
import { getRestaurantUsage } from "@/app/actions/superadmin-analytics";
import { normalizeCurrency } from "@/lib/currency";
import { parseUsagePeriod } from "@/lib/usage-analytics";
import { PeriodSwitch } from "../../_components/period-switch";
import { UsageAnalytics } from "./_components/usage-analytics";
import { ChevronLeft } from "lucide-react";

export default async function RestaurantDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { id } = await params;
  const period = parseUsagePeriod((await searchParams).period);
  const [result, usage] = await Promise.all([getRestaurantWithStaff(id), getRestaurantUsage(id, period)]);

  if (!result) notFound();

  const { restaurant: r, staff } = result;

  return (
    <div className="p-4 sm:p-6 lg:p-8 w-full max-w-6xl">
      <Link
        href="/superadmin/dashboard"
        className="inline-flex items-center gap-1.5 text-sm mb-6"
        style={{ color: "var(--color-ink-mute)" }}
      >
        <ChevronLeft size={14} />
        Restaurants
      </Link>

      {/* Restaurant info card — editable */}
      <RestaurantDetailClient restaurant={r} />

      {/* Usage analytics */}
      <section className="mb-8">
        <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
          <div>
            <h2 className="text-base" style={{ color: "var(--color-ink)", fontWeight: 400 }}>
              Usage
            </h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
              {period === "today" ? usage.to : `${usage.from} – ${usage.to}`} · Nepal time
            </p>
          </div>
          <PeriodSwitch basePath={`/superadmin/restaurants/${r.id}`} current={period} />
        </div>
        <UsageAnalytics
          usage={usage}
          currency={normalizeCurrency(r.settings?.currency)}
          showRooms={hasRooms(normalizeBusinessType(r.type))}
        />
      </section>

      {/* Staff section */}
      <div className="max-w-4xl">
        <div className="flex items-center justify-between mb-4">
          <h2
            className="text-base"
            style={{ color: "var(--color-ink)", fontWeight: 400 }}
          >
            Staff members
            <span className="ml-2 text-sm" style={{ color: "var(--color-ink-mute)" }}>
              ({staff.length})
            </span>
          </h2>
        </div>

        <div className="mb-6">
          <StaffSection
            staff={staff}
            restaurantSlug={r.slug}
            restaurantId={r.id}
            businessType={normalizeBusinessType(r.type)}
            membershipEnabled={r.membership_enabled}
          />
        </div>

        <AddStaffForm restaurantId={r.id} businessType={normalizeBusinessType(r.type)} membershipEnabled={r.membership_enabled} />
      </div>
    </div>
  );
}
