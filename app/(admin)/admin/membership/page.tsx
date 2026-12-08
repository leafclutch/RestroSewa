import { notFound } from "next/navigation";
import { requireRestaurantAdmin } from "@/lib/auth/guards";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { listMemberships } from "@/app/actions/membership";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { MembershipManager } from "./_components/membership-manager";

export default async function MembershipPage() {
  const { restaurantUser } = await requireRestaurantAdmin();
  const config = await getRestaurantConfig(restaurantUser.restaurant_id);
  if (!config.membershipEnabled) notFound();

  const rows = await listMemberships();

  return (
    <div className="p-4 md:p-8">
      {/* Live: a till application or another device's decision re-renders this in place. */}
      <RealtimeRefresh topics={["membership"]} />
      <h1
        className="text-2xl mb-1"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        Membership
      </h1>
      <p className="text-sm mb-8" style={{ color: "var(--color-ink-mute)" }}>
        Members get a discount at the till. Review requests and manage members.
      </p>

      <MembershipManager
        rows={rows}
        canManage
        canEditSettings
        settings={{ percent: config.membershipPercent, autoAccept: config.membershipAutoAccept }}
      />
    </div>
  );
}
