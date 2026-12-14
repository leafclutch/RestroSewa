import Link from "next/link";
import type { RestaurantRow } from "@/app/actions/restaurants";
import { Button } from "@/components/ui/button";
import { RestaurantLogo } from "@/components/branding/restaurant-logo";
import { Plus } from "lucide-react";
import type { getUsageRanking } from "@/app/actions/superadmin-analytics";
import { INACTIVE_AFTER_DAYS, USAGE_PERIODS, type UsagePeriod } from "@/lib/usage-analytics";
import { PeriodSwitch, StatTile } from "../../_components/period-switch";
import { UsageRanking } from "./usage-ranking";
import { UsageCharts } from "./usage-charts";
import { METRIC_COLOR } from "../../_components/metric-colors";

const TIER_COLORS: Record<string, string> = {
  free: "#64748d",
  basic: "#1a7a4a",
  pro: "#533afd",
};

const TYPE_LABELS: Record<string, string> = {
  restaurant: "Restaurant",
  hotel: "Hotel",
  restaurant_hotel: "Restaurant + Hotel",
  cafe: "Café",
  lodge: "Lodge",
  guesthouse: "Guesthouse",
  resort: "Resort",
};

function RestaurantCard({ r }: { r: RestaurantRow }) {
  return (
    <Link
      href={`/superadmin/restaurants/${r.id}`}
      className="flex items-center gap-4 px-5 py-4 rounded-xl border transition-colors"
      style={{
        background: "var(--color-canvas)",
        borderColor: "var(--color-hairline)",
      }}
    >
      <div
        className="w-2 h-2 rounded-full shrink-0"
        style={{ background: r.is_active ? "#1a7a4a" : "#d1d5db" }}
      />

      <RestaurantLogo name={r.name} logoUrl={r.logo_url} size={34} />

      <div className="flex-1 min-w-0">
        <p
          className="text-sm font-medium truncate"
          style={{ color: "var(--color-ink)" }}
        >
          {r.name}
        </p>
        <p className="text-xs truncate" style={{ color: "var(--color-ink-mute)" }}>
          hrestrosewa.com/c/{r.slug}
        </p>
      </div>

      {/* Dropped below sm: dot + logo + type pill + tier already crowd a phone
          width down to almost nothing for the name — the one thing on this row
          that actually varies and needs the space. */}
      <span
        className="hidden sm:inline-block text-xs px-2 py-0.5 rounded-full border shrink-0"
        style={{
          color: "var(--color-ink-mute)",
          borderColor: "var(--color-hairline)",
          fontSize: 11,
        }}
      >
        {TYPE_LABELS[r.type] ?? r.type}
      </span>

      <span
        className="text-xs font-medium shrink-0"
        style={{ color: TIER_COLORS[r.subscription_tier] ?? "#64748d" }}
      >
        {r.subscription_tier.toUpperCase()}
      </span>
    </Link>
  );
}

/** Presentational: the page fetches, this renders (lets the layout be checked with sample data). */
export function DashboardView({
  restaurants,
  usage,
  period,
}: {
  restaurants: RestaurantRow[];
  usage: Awaited<ReturnType<typeof getUsageRanking>>;
  period: UsagePeriod;
}) {
  const periodLabel = USAGE_PERIODS.find((p) => p.value === period)?.label ?? "";

  // Platform-wide figures. Sales are deliberately absent: restaurants can bill in
  // different currencies, so a summed figure would be meaningless.
  const sum = (f: (r: (typeof usage.rows)[number]) => number) => usage.rows.reduce((a, r) => a + f(r), 0);
  const activeInPeriod = usage.rows.filter((r) => r.totals.sessions + r.totals.bills + r.totals.check_ins > 0).length;
  const sessions = sum((r) => r.totals.sessions);
  const qr = sum((r) => r.totals.qr_sessions);
  const idle = usage.rows.filter((r) => r.idle_days === null || r.idle_days >= INACTIVE_AFTER_DAYS).length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 w-full max-w-[1600px] mx-auto flex flex-col gap-8">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1
            className="text-xl"
            style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
          >
            Restaurants
          </h1>
          <p className="text-sm mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
            {restaurants.length} total
          </p>
        </div>
        <Link href="/superadmin/restaurants/new">
          <Button variant="primary" className="flex items-center gap-2">
            <Plus size={15} strokeWidth={2} />
            New restaurant
          </Button>
        </Link>
      </div>

      {restaurants.length === 0 ? (
        <div
          className="rounded-xl border px-4 sm:px-8 py-16 text-center"
          style={{
            background: "var(--color-canvas)",
            borderColor: "var(--color-hairline)",
            borderStyle: "dashed",
          }}
        >
          <p className="text-sm" style={{ color: "var(--color-ink-mute)" }}>
            No restaurants yet.
          </p>
          <Link href="/superadmin/restaurants/new" className="mt-3 inline-block">
            <Button variant="secondary">Create first restaurant</Button>
          </Link>
        </div>
      ) : (
        <>
          {/* Usage */}
          <section className="flex flex-col gap-4">
            <div className="flex items-end justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-base" style={{ color: "var(--color-ink)", fontWeight: 400 }}>
                  Usage
                </h2>
                <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
                  Activity per restaurant · {periodLabel}
                  {period !== "today" && ` (${usage.from} – ${usage.to})`} · Nepal time
                </p>
              </div>
              <PeriodSwitch basePath="/superadmin/dashboard" current={period} />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 sm:gap-3">
              <StatTile label="Active" value={`${activeInPeriod} / ${usage.rows.length}`} sub="restaurants used it" accent={METRIC_COLOR.sales} />
              <StatTile label="Tables opened" value={sum((r) => r.totals.tables_opened).toLocaleString()} sub={`${sum((r) => r.totals.walk_ins_opened).toLocaleString()} walk-ins`} accent={METRIC_COLOR.tables_opened} />
              <StatTile label="Bills" value={sum((r) => r.totals.bills).toLocaleString()} sub={`${sum((r) => r.totals.items).toLocaleString()} items ordered`} accent={METRIC_COLOR.bills} />
              <StatTile
                label="QR share"
                value={sessions > 0 ? `${Math.round((qr / sessions) * 100)}%` : "—"}
                sub={`${qr.toLocaleString()} of ${sessions.toLocaleString()} sessions`}
                accent={METRIC_COLOR.qr_sessions}
              />
              <StatTile label="Idle" value={idle} sub={`no activity ${INACTIVE_AFTER_DAYS}+ days`} accent="var(--color-ruby)" />
            </div>

            <UsageCharts trend={usage.trend} rows={usage.rows} />

            <UsageRanking rows={usage.rows} />
          </section>

          {/* Directory */}
          <section className="flex flex-col gap-3">
            <h2 className="text-base" style={{ color: "var(--color-ink)", fontWeight: 400 }}>
              All restaurants
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 min-[1700px]:grid-cols-3 gap-2">
              {restaurants.map((r) => (
                <RestaurantCard key={r.id} r={r} />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
