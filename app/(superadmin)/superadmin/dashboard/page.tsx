import { getAllRestaurants } from "@/app/actions/restaurants";
import { getUsageRanking } from "@/app/actions/superadmin-analytics";
import { parseUsagePeriod } from "@/lib/usage-analytics";
import { DashboardView } from "./_components/dashboard-view";

export default async function SuperAdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const period = parseUsagePeriod((await searchParams).period);
  const [restaurants, usage] = await Promise.all([getAllRestaurants(), getUsageRanking(period)]);
  return <DashboardView restaurants={restaurants} usage={usage} period={period} />;
}
