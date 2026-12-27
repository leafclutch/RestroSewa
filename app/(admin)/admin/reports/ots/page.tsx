import { requireRestaurantAdmin } from "@/lib/auth/guards";
import { getOtReport } from "@/app/actions/ot-report";
import { ReportTabs } from "../_components/report-tabs";
import { OtReportClient } from "./_components/ot-report-client";

// Every KOT/BOT and cancellation ticket ever issued. Admins only, like the rest of Reports;
// getOtReport re-checks the role.
export default async function OtReportPage() {
  await requireRestaurantAdmin();
  const report = await getOtReport({ period: "today" });

  return (
    <div className="p-4 md:p-8">
      <h1
        className="text-2xl mb-4"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        Reports
      </h1>
      <ReportTabs active="ots" />
      <OtReportClient initial={report} />
    </div>
  );
}
