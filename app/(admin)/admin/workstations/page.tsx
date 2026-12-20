import { requireAdminOrPermission } from "@/lib/auth/guards";
import { hasAnyPermission, PERMISSIONS } from "@/lib/permissions";
import { getWorkstations } from "@/app/actions/workstations";
import type { PaperWidth } from "@/app/actions/workstations";
import { getPrintingAdminData } from "@/app/actions/printers";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { WorkstationsClient } from "./_components/workstations-client";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export default async function WorkstationsPage() {
  const { restaurantUser } = await requireAdminOrPermission(PERMISSIONS.MANAGE_MENU);
  const [workstations, config] = await Promise.all([
    getWorkstations(restaurantUser.restaurant_id),
    getRestaurantConfig(restaurantUser.restaurant_id),
  ]);
  const printingData = config.autoKotPrintFeatureEnabled
    ? await getPrintingAdminData(restaurantUser.restaurant_id)
    : null;
  const paperWidth: PaperWidth = config.paper_width_mm === 58 ? "58" : "80";
  const canManagePrinters = restaurantUser.role === "restaurant_admin";
  const canRetryPrintJobs = hasAnyPermission(restaurantUser, [
    PERMISSIONS.CREATE_ORDERS,
    PERMISSIONS.PROCESS_PAYMENTS,
    PERMISSIONS.CLOSE_BILLS,
  ]);

  return (
    <div className="p-4 md:p-8">
      {/* Live: another device's change or print job status update re-renders in place. */}
      <RealtimeRefresh
        topics={
          config.autoKotPrintFeatureEnabled
            ? ["workstations", "menu", "staff", "settings", "print_jobs"]
            : ["workstations", "menu", "staff", "settings"]
        }
      />
      <h1
        className="text-2xl mb-1"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        {config.autoKotPrintFeatureEnabled ? "Workstations & Printing" : "Workstations"}
      </h1>
      <p className="text-sm mb-6" style={{ color: "var(--color-ink-mute)" }}>
        {config.autoKotPrintFeatureEnabled
          ? "Stations where orders are prepared — Kitchen, Bar, Grill, etc. Configure automatic thermal printer routing and monitor the print queue."
          : "Stations where orders are prepared — Kitchen, Bar, Grill, etc. Menu items route to their workstation when ordered."}
      </p>

      <WorkstationsClient
        workstations={workstations}
        restaurantId={restaurantUser.restaurant_id}
        paperWidth={paperWidth}
        printingData={printingData}
        canManagePrinters={canManagePrinters}
        canRetryPrintJobs={canRetryPrintJobs}
      />
    </div>
  );
}
